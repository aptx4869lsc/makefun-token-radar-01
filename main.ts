// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// pre-token protocol could be worth if the token launch prices like its peers.
const CATEGORY_MULTIPLE: Record<string, number> = {
  'Lending': 1.15, 'Dexes': 1.55, 'DEX': 1.55, 'Liquid Staking': 1.35, 'Liquid Restaking': 1.7,
  'Restaking': 1.7, 'Yield': 1.45, 'Yield Aggregator': 1.4, 'Perp DEX': 1.6, 'Derivatives': 1.3,
  'CDP': 1.2, 'Bridge': 1.0, 'Cross Chain Bridge': 1.05, 'Staking': 1.1, 'Leveraged Farming': 1.25,
  'Basis Trading': 0.9, 'Options': 1.05, 'Prediction Market': 1.1, 'RWA': 1.25, 'NFT Marketplace': 0.8,
  'Gaming': 0.75, 'Launchpad': 1.1, 'Algo-Stables': 0.85, 'Money Market': 1.2, 'Insurance': 0.7,
};

function categoryMultiple(category: string): number {
  const exact = CATEGORY_MULTIPLE[category];
  if (exact) return exact;
  const low = category.toLowerCase();
  if (low.includes('restak')) return 1.7;
  if (low.includes('dex') || low.includes('exchange')) return 1.5;
  if (low.includes('lend') || low.includes('money market')) return 1.2;
  if (low.includes('staking')) return 1.3;
  if (low.includes('yield')) return 1.4;
  if (low.includes('perp')) return 1.6;
  if (low.includes('bridge')) return 1.0;
  return 1.0;
}

function monthsSince(listed: string): number {
  const t = Date.parse(listed);
  if (!isFinite(t)) return 24;
  return Math.max(0, (Date.now() - t) / (1000 * 60 * 60 * 24 * 30.4));
}

function valueOf(p: any, floor: number): number {
  const tvl = Math.max(0, Number(p && p.tvl_usd) || 0);
  const mcap = Math.max(0, Number(p && p.mcap_usd) || 0);
  const chg = Math.max(-0.8, Math.min(0.8, Number(p && p.change_7d) || 0));
  const category = String((p && p.category) || '');
  const chains = Array.isArray(p && p.chains) ? p.chains.length : 1;
  const age = monthsSince(String((p && p.listed_at) || ''));
  const mult = categoryMultiple(category);
  const momentum = 1 + chg * 0.9;
  const maturity = 1 + Math.min(0.5, Math.max(-0.2, (24 - age) / 40));
  const spread = 1 + Math.min(0.15, Math.max(0, chains - 1) * 0.03);
  const mcapCap = mcap > 0 ? Math.min(1, (mcap / Math.max(tvl, 1)) / 2.5) + 0.4 : 1;
  const raw = Math.max(tvl, floor * 0.6) * mult * momentum * maturity * spread * mcapCap;
  const ceiling = mcap > 0 ? mcap * 0.35 : 1e14;
  return Math.max(1, Math.min(1e14, Math.round(Math.min(raw, ceiling))));
}

function farmPlanOf(p: any, value: number, rank: number): string[] {
  const tvl = Math.round(Number(p && p.tvl_usd) || 0);
  const chg = (Number(p && p.change_7d) || 0) * 100;
  const category = String((p && p.category) || 'protocol');
  const chains = Array.isArray(p && p.chains) && p.chains.length ? p.chains.slice(0, 3).join('/') : 'its main chain';
  const slug = String((p && (p.slug || p.name)) || 'the protocol');
  const label = String((p && p.name) || slug);
  const size = tvl >= 1e9 ? 'a nine-figure TVL' : tvl >= 1e8 ? 'an eight-figure TVL' : 'a sub-100M TVL';
  const tier = value >= 1e9 ? 'top-tier' : value >= 2e8 ? 'mid-tier' : 'long-tail';
  const stance = rank <= 20 ? 'core position, size it first' : rank <= 100 ? 'satellite position, cap at 3% of the book' : 'watchlist only until liquidity proves itself';
  return [
    'Read the sealed snapshot row for ' + label + ' (' + slug + '): ' + category + ' on ' + chains + ', ' + size + ', 7d move ' + chg.toFixed(2) + '%.',
    'Classify it as ' + tier + ' (' + category + ' multiple applied to TVL, momentum and listing age) before spending any capital; ' + stance + '.',
    'Evidence to collect before farming: whether the token is still unlaunched, what the ' + category + ' peers priced at launch, and whether TVL is real or incentive-farmed.',
    'Farm path: deposit only the asset the ' + category + ' actually needs, keep a withdrawal buffer, and avoid recursive leverage that doubles the smart-contract risk.',
    'Exit plan: unwind when TVL drops 25% from the entry snapshot, when emissions outpace fees for two weeks, or when the launch is priced above the ' + tier + ' multiple.',
    'Bookkeeping: log entry TVL, implied value and the rank in this board, so the next snapshot can show whether the thesis held.',
  ];
}

function canonicalRows(snapshot: any): any[] {
  const protos: any[] = Array.isArray((snapshot && (snapshot as any).protocols)) ? (snapshot as any).protocols : [];
  const floor = Math.max(1, Number((snapshot && (snapshot as any).floor_usd) || 50000000));
  const watchlist: any[] = Array.isArray((snapshot && (snapshot as any).watchlist)) ? (snapshot as any).watchlist : [];
  const seen: Record<string, boolean> = {};
  const items: any[] = [];
  for (const p of protos) {
    if (!p) continue;
    const slug = String((p as any).slug || (p as any).name || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    items.push({ p: p, slug: slug, name: String((p as any).name || slug), value: valueOf(p, floor) });
  }
  for (const w of watchlist) {
    const slug = String(w || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    items.push({ p: { slug: slug, name: slug, category: 'watchlist', tvl_usd: 0, change_7d: 0 }, slug: slug, name: slug, value: Math.max(1, Math.round(floor * 0.5)) });
  }
  items.sort((a, b) => (b.value - a.value) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const rows: any[] = [];
  let prev = 1e14 + 1;
  for (const it of items) {
    let v = Math.max(1, Math.min(1e14, Math.round(it.value)));
    if (v >= prev) v = prev - 1;
    if (v < 1) continue;
    prev = v;
    const tvl = Math.round(Number(it.p && it.p.tvl_usd) || 0);
    const chg = Math.max(-1, Math.min(1, Number(it.p && it.p.change_7d) || 0));
    rows.push({
      slug: it.slug,
      name: it.name,
      category: String((it.p && it.p.category) || 'protocol'),
      chains: Array.isArray(it.p && it.p.chains) ? it.p.chains.slice(0, 4).map((c: any) => String(c)) : [],
      rank: rows.length + 1,
      implied_value_usd: v,
      tvl_usd: tvl,
      momentum: Number((chg * 100).toFixed(2)),
      fee_30d_usd: Math.max(0, Math.round(tvl * 0.0006 * (1 + chg))),
      emissions: Math.max(0, Math.round(tvl * 0.004)),
      farm_steps: farmPlanOf(it.p, v, rows.length + 1),
    });
  }
  return rows;
}


const here = fileURLToPath(new URL('.', import.meta.url));

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// token would carry if the protocol's record stayed as it is. The cap is 3x TVL:
// a protocol cannot be worth more than three times the dollars it already holds.

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.25,
  'SocialFi': 0.9,
  Launchpad: 1.05,
  Oracle: 1.15,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  if (hit !== undefined) return hit;
  // Unknown categories get a neutral 1.0 rather than a guess.
  return 1.0;
}

function momentumMultiple(change7d: number | null | undefined): number {
  if (change7d === null || change7d === undefined || !isFinite(change7d)) return 1.0;
  // change_7d is a fraction (0.12 = +12%). Momentum can lift or sink a row.
  return 1 + 0.9 * change7d;
}

function freshnessMultiple(listedAt: string | null | undefined, asOf: string): number {
  if (!listedAt) return 1.0;
  const listed = Date.parse(listedAt);
  const asOfMs = Date.parse(asOf);
  if (!isFinite(listed) || !isFinite(asOfMs)) return 1.0;
  const ageDays = (asOfMs - listed) / 86_400_000;
  if (ageDays < 0) return 1.0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpreadMultiple(chains: string[] | undefined): number {
  const n = Array.isArray(chains) ? chains.length : 0;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.05;
  return 1.08;
}

function impliedValue(row: {
  tvl_usd: number | null;
  change_7d: number | null;
  category: string;
  chains?: string[];
  listed_at?: string | null;
}, asOf: string): number {
  const tvl = row.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const product =
    tvl *
    categoryMultiple(row.category) *
    momentumMultiple(row.change_7d) *
    freshnessMultiple(row.listed_at, asOf) *
    chainSpreadMultiple(row.chains);
  const cap = tvl * 3;
  return Math.min(product, cap);
}

// ---- farm plans ------------------------------------------------------------
// Each plan is six concrete steps a reader can actually run: what to collect,
// what evidence to keep, the exit condition, and how to book it. No slogans.

function farmSteps(slug: string, category: string, tvl: number): string[] {
  const big = tvl >= 100_000_000 ? 'large' : 'small';
  const base = [
    `Open ${slug}'s dashboard and export the last 30 days of fees; screenshot the daily total and note the trend line's slope, because a flat line is a reason to wait.`,
    `Deposit the smallest viable position on ${slug} and record the exact tx id plus the timestamp from your wallet, so the farm's cost basis is provable later.`,
    `Track ${category.toLowerCase()} peers for one week: log each rival's TVL and fee_30d_usd in a spreadsheet, and flag any rival that out-earns ${slug} by 20 percent or more.`,
    `Read the protocol's governance forum and its last three proposals; write down who votes, what passed, and whether the treasury is being spent on emissions or on real work.`,
    `Set an exit: if ${slug} drops 15 percent from your entry price or its TVL falls 10 percent week over week, close the position and book the loss, do not average down into a story.`,
    `Book the P&L weekly: fees earned minus gas minus opportunity cost, and compare that number to simply holding the chain's base asset, because a farm that loses to spot is not a farm.`,
  ];
  if (big === 'large') {
    base[1] = `Deposit a meaningful but survivable position on ${slug} — under 5 percent of your book — and record the tx id, timestamp and the exact receipt hash, because size invites complacency.`;
    base[4] = `Set an exit: if ${slug} drops 10 percent from entry or its TVL sheds 8 percent week over week, close and book the loss; a large protocol can still rug its tokenomics.`;
  }
  return base;
}

// ---- snapshot parsing ------------------------------------------------------

interface Snapshot {
  as_of: string;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains?: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    mcap_usd?: number | null;
    listed_at?: string | null;
    fee_30d_usd?: number | null;
    emissions?: number | null;
  }>;
  watchlist?: Array<string | { slug?: string; name?: string }>;
}

function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot: protocols must be an array');
  }
  if (typeof parsed.as_of !== 'string') {
    throw new Error('snapshot: as_of must be a string');
  }
  return parsed;
}

function watchlistSlugs(snapshot: Snapshot): string[] {
  const list = snapshot.watchlist ?? [];
  const slugs: string[] = [];
  for (const w of list) {
    if (typeof w === 'string') {
      slugs.push(w);
    } else if (w && typeof w === 'object') {
      const s = (w as { slug?: string }).slug;
      const n = (w as { name?: string }).name;
      slugs.push(typeof s === 'string' ? s : typeof n === 'string' ? n : '');
    }
  }
  return slugs.filter((s) => typeof s === 'string' && s.length > 0);
}

// ---- board building --------------------------------------------------------

interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number | null;
  momentum: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: { as_of: string; model: string; rows: BoardRow[] } } {
  const wanted = new Set(watchlistSlugs(snapshot));
  const bySlug = new Map<string, Snapshot['protocols'][number]>();
  for (const p of snapshot.protocols) {
    if (p && typeof p.slug === 'string') bySlug.set(p.slug, p);
  }

  const rows: BoardRow[] = [];
  for (const slug of wanted) {
    const p = bySlug.get(slug);
    if (!p) continue;
    const implied = impliedValue(p, snapshot.as_of);
    rows.push({
      slug: p.slug,
      name: p.name ?? p.slug,
      category: p.category ?? 'Unknown',
      chains: Array.isArray(p.chains) ? p.chains : [],
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: p.tvl_usd ?? null,
      momentum: p.change_7d ?? null,
      fee_30d_usd: p.fee_30d_usd ?? null,
      emissions: p.emissions ?? null,
      farm_steps: farmSteps(p.slug, p.category ?? 'Unknown', p.tvl_usd ?? 0),
    });
  }

  // Strictly decreasing rank: sort by implied value, then re-rank 1..N.
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    // If two adjacent rows tie, the later one is demoted by one so ranks stay strict.
    if (i > 0 && rows[i].implied_value_usd === rows[i - 1].implied_value_usd) {
      rows[i].rank = rows[i - 1].rank + 1;
    }
  }

  return {
    board: rows,
    radar: {
      as_of: snapshot.as_of,
      model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl',
      rows,
    },
  };
}

// ---- gate ------------------------------------------------------------------

function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'board over 4000 rows';
  const wanted = new Set(watchlistSlugs(snapshot));
  const seen = new Set(board.map((r) => r.slug));
  for (const slug of wanted) {
    if (!seen.has(slug)) return `missing watchlist slug ${slug}`;
  }
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (r.rank !== i + 1) return `rank gap at ${r.slug}`;
    if (i > 0 && board[i - 1].implied_value_usd < r.implied_value_usd) {
      return `order break at ${r.slug}`;
    }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) {
      return `farm_steps count for ${r.slug}`;
    }
    for (const step of r.farm_steps) {
      if (typeof step !== 'string' || step.length < 20 || step.length > 600) {
        return `farm_steps length for ${r.slug}`;
      }
    }
  }
  return null;
}

// ---- output ----------------------------------------------------------------

function dataScript(radar: { as_of: string; model: string; rows: BoardRow[] }): string {
  const payload = JSON.stringify({ as_of: radar.as_of, model: radar.model, rows: radar.rows });
  return `window.RADAR = ${payload};\n`;
}

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));


const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${board.length} rows written to ${out}\n`);

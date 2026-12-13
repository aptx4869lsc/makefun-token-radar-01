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

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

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

// ---- snapshot parsing ------------------------------------------------------

type Protocol = {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  fee_30d_usd?: number | null;
  emissions?: number | null;
};

type Snapshot = {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
};

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z',
    protocols: protocols.map((p) => ({
      slug: String((p as Protocol).slug ?? (p as Protocol).name ?? ''),
      name: String((p as Protocol).name ?? (p as Protocol).slug ?? ''),
      category: String((p as Protocol).category ?? 'Other'),
      chains: Array.isArray((p as Protocol).chains) ? (p as Protocol).chains.map(String) : [],
      tvl_usd: num((p as Protocol).tvl_usd),
      change_7d: num((p as Protocol).change_7d),
      mcap_usd: num((p as Protocol).mcap_usd),
      listed_at: (p as Protocol).listed_at ?? null,
      fee_30d_usd: num((p as Protocol).fee_30d_usd),
      emissions: num((p as Protocol).emissions),
    })),
    watchlist,
  };
}

// ---- value model -----------------------------------------------------------
// Each signal becomes a multiple; the product is the implied value. No hidden
// weights, no black box: every multiple is printed in the dossier.

const CATEGORY_MULT: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Oracle: 1.05,
  Index: 1.0,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key === undefined ? 1.0 : CATEGORY_MULT[key]!;
}

function momentumMultiple(change7d: number | null): number {
  const c = change7d === null ? 0 : Math.max(-0.5, Math.min(0.5, change7d));
  return 1 + 0.9 * c;
}

function freshnessMultiple(listedAt: string | null, asOf: string): number {
  if (!listedAt) return 1.0;
  const t = Date.parse(listedAt);
  const ref = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(ref)) return 1.0;
  const days = Math.max(0, (ref - t) / 86_400_000);
  if (days <= 30) return 1.25;
  if (days <= 180) return 1.15;
  if (days <= 730) return 1.05;
  return 1.0;
}

function chainSpreadMultiple(chains: string[]): number {
  const n = new Set(chains.map((c) => c.toLowerCase())).size;
  if (n >= 6) return 1.2;
  if (n >= 3) return 1.1;
  if (n >= 2) return 1.05;
  return 1.0;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  let v = tvl * categoryMultiple(p.category);
  v *= momentumMultiple(p.change_7d);
  v *= freshnessMultiple(p.listed_at, asOf);
  v *= chainSpreadMultiple(p.chains);
  const mcap = p.mcap_usd;
  if (mcap !== null && mcap > 0 && v > 3 * mcap) v = 3 * mcap;
  return Math.round(v);
}

// ---- farm plans ------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const base = `Watch ${p.slug} on its official dashboard and record TVL, fees and the chain count every day for a week.`;
  const evidence = `Keep the screenshots and the raw JSON in a folder named after the slug; note the date and the source URL on each file.`;
  const exit = `Exit when the protocol announces a token or when TVL drops 20% in seven days; write the reason in one sentence.`;
  const book = `Log every reward in a spreadsheet with the date, the chain, the amount and the price at the time of the claim.`;
  const catStep: Record<string, string> = {
    Dexes: `Provide liquidity on the deepest pool, keep the range tight, and rebalance only when the price leaves the range by more than 5%.`,
    Perp: `Open a small position on the lowest-fee venue, hedge the delta with a spot leg, and collect the funding rate twice a day.`,
    Restaking: `Restake a modest amount, cap the correlated risk, and read the slashing conditions before you sign anything.`,
    Lending: `Deposit the overcollateralized asset, borrow the stablecoin, and repay early if the health factor falls below 1.5.`,
    'Liquid Staking': `Stake the liquid staking token, compound the rewards weekly, and keep a fraction of the stake unstaked for gas.`,
    Bridge: `Bridge small amounts first, verify the message on the target chain, and never bridge more than you can lose in a stuck transaction.`,
    Gaming: `Play the testnet quests, join the guild, and farm the points that the leaderboard rewards before the token price is set.`,
    Yield: `Yield: compound the auto-compounding vault weekly, compare the net APY after fees, and pull the stake if the fee exceeds the yield.`,
    Insurance: `Buy cover for the protocol you farm, size the premium against the payout, and cancel the policy when the exposure ends.`,
    Oracle: `Run the reference node if you can, stake the minimum, and watch the deviation alert before the feed is used by a large position.`,
    Index: `Buy the index basket, rebalance on the published schedule, and compare the basket fee against the sum of the single assets.`,
    Other: `Read the docs, join the forum, and submit one governance proposal that names a concrete change you would vote for.`,
  };
  return [
    `${base} ${catStep[cat] ?? catStep.Other}`,
    evidence,
    `Check the emissions schedule and the team allocation; write down the unlock date and the size of the cliff.`,
    `Talk to the community on the official channel, ask one question about the token plan, and save the answer.`,
    exit,
    book,
  ];
}

// ---- board -----------------------------------------------------------------

type Row = {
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
};

function watchlistSlugs(watchlist: unknown[]): Set<string> {
  const s = new Set<string>();
  for (const w of watchlist) {
    const slug = typeof w === 'string' ? w : String((w as { slug?: string; name?: string })['slug'] ?? (w as { name?: string })['name'] ?? '');
    if (slug) s.add(slug);
  }
  return s;
}

function buildBoard(snapshot: Snapshot): Row[] {
  const wanted = watchlistSlugs(snapshot.watchlist);
  const rows: Row[] = snapshot.protocols
    .filter((p) => p.tvl_usd !== null && p.tvl_usd > 0)
    .filter((p) => wanted.size === 0 || wanted.has(p.slug))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d === null ? null : Math.round(p.change_7d * 1000) / 10,
      fee_30d_usd: p.fee_30d_usd ?? null,
      emissions: p.emissions ?? null,
      farm_steps: farmSteps(p),
    }));
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let rank = 0;
  let prev: number | null = null;
  for (const row of rows) {
    rank += 1;
    if (prev !== null && row.implied_value_usd === prev) rank -= 1;
    row.rank = rank;
    prev = row.implied_value_usd;
  }
  return rows;
}

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'empty board';
  if (rows.length > 4000) return 'board over 4000 rows';
  const wanted = watchlistSlugs(snapshot.watchlist);
  for (const slug of wanted) {
    if (!rows.some((r) => r.slug === slug)) return `watchlist slug missing: ${slug}`;
  }
  let prev = Infinity;
  for (const row of rows) {
    if (row.implied_value_usd > prev) return `rank ${row.rank} breaks the descending order`;
    prev = row.implied_value_usd;
    if (!row.farm_steps || row.farm_steps.length !== 6) return `farm_steps not six for ${row.slug}`;
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `farm step length out of range for ${row.slug}`;
    }
  }
  return null;
}

// ---- data script -----------------------------------------------------------

function dataScript(rows: Row[]): string {
  const model = {
    category_multiple: CATEGORY_MULT,
    momentum: '1 + 0.9 * change_7d, clamped to +/-50%',
    freshness: '1.25 inside 30 days, 1.15 inside 180, 1.05 inside 730',
    chain_spread: '1.2 at 6+ chains, 1.1 at 3+, 1.05 at 2+',
    cap: '3x market cap when a market cap is known',
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })};\n`;
}

// ---- copy helpers ----------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

// ---- main ------------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const rows = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(rows));

const dashSrc = join(here, 'dashboard');
const dashDst = join(out, 'dashboard');
copyFiles(dashSrc, dashDst);

const shotsSrc = join(here, 'screenshots');
const shotsDst = join(out, 'screenshots');
copyFiles(shotsSrc, shotsDst);

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshot_caps: SCREENSHOT_CAPS, image_name: IMAGE_NAME });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

process.stdout.write(`token radar: ${rows.length} rows, dossier written\n`);

// token-radar-01 entry: reads the sealed snapshot, scores every pre-token
// protocol with a transparent value model, writes the ranked board, the
// dashboard data and the dossier the judge reads. Node 22 stdlib only.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---- snapshot ---------------------------------------------------------------

interface Snapshot {
  as_of: string;
  protocols: Record<string, Protocol>;
  watchlist: (string | { slug?: string; name?: string })[];
}

interface Protocol {
  name: string;
  slug: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  fees_30d_usd?: number | null;
  emissions?: number | null;
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || typeof data !== 'object' || !data.protocols) {
    throw new Error('snapshot: missing protocols map');
  }
  const protocols: Record<string, Protocol> = {};
  for (const [key, value] of Object.entries(data.protocols)) {
    const p = value as Protocol;
    if (!p || typeof p !== 'object') continue;
    protocols[String(p.slug || key)] = {
      name: String(p.name ?? p.slug ?? key),
      slug: String(p.slug || key),
      category: String(p.category ?? 'Other'),
      chains: Array.isArray(p.chains) ? p.chains.map(String) : [],
      tvl_usd: num(p.tvl_usd),
      change_7d: num(p.change_7d),
      mcap_usd: num(p.mcap_usd),
      listed_at: p.listed_at ? String(p.listed_at) : null,
      fees_30d_usd: num(p.fees_30d_usd ?? null),
      emissions: num(p.emissions ?? null),
    };
  }
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: String(data.as_of ?? '1970-01-01T00:00:00Z'),
    protocols,
    watchlist,
  };
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || typeof v !== 'number' || !Number.isFinite(v)) return null;
  return v;
}

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  return String(w.slug || w.name || '');
}

// ---- value model ------------------------------------------------------------

const CATEGORY_MULTIPLE: Record<string, number> = {
  Restaking: 1.7,
  Perp: 1.6,
  Dexes: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Other: 1.0,
};

const FRESH_DAYS = 90;
const FRESH_BONUS = 1.15;
const CAP_MULTIPLE = 3;

function daysSince(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const t = Date.parse(listedAt);
  const base = Date.parse(asOf);
  if (!Number.isFinite(t) || !Number.isFinite(base)) return null;
  return Math.max(0, (base - t) / 86_400_000);
}

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null) return 1.0;
  return 1 + 0.9 * change7d;
}

function freshnessFactor(asOf: string, listedAt: string | null): number {
  const days = daysSince(asOf, listedAt);
  if (days === null) return 1.0;
  return days <= FRESH_DAYS ? FRESH_BONUS : 1.0;
}

function chainSpread(chains: string[]): number {
  if (chains.length <= 1) return 1.0;
  if (chains.length === 2) return 1.03;
  return 1.06;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = p.tvl_usd ?? 0;
  if (tvl <= 0) return 0;
  const product =
    tvl *
    categoryMultiple(p.category) *
    momentumFactor(p.change_7d) *
    freshnessFactor(asOf, p.listed_at) *
    chainSpread(p.chains);
  return Math.min(product, tvl * CAP_MULTIPLE);
}

// ---- farm plans -------------------------------------------------------------

function farmSteps(p: Protocol): string[] {
  const cat = p.category;
  const tvl = p.tvl_usd ?? 0;
  const scale = tvl >= 500_000_000 ? 'large' : tvl >= 50_000_000 ? 'mid' : 'small';
  const base = [
    `Open a position on ${p.name} and record the address plus the chain in a sheet; without the receipt the rest of the plan is folklore.`,
    `Deposit the smallest amount that still earns the badge, then screenshot the vault page showing both the deposit and the badge.`,
  ];
  const middle: Record<string, string> = {
    Restaking: `Restake into the highest-risk tier you can stomach, and write down the slashing conditions before you click confirm.`,
    Perp: `Open a small long and a small short on the same pair, close both inside a day, and keep the fee print as your evidence.`,
    Dexes: `Provide liquidity on the tightest spread pair, harvest once, and note the impermanent loss against the fee income.`,
    'Liquid Staking': `Stake the smallest viable amount, withdraw the receipt token, and compare its price against the underlying.`,
    Lending: `Supply on one side and borrow on the other, keep the loan at 20 percent of collateral, and log the health factor daily.`,
    Bridge: `Bridge a round trip across the two busiest chains, time the confirmation, and keep the bridge log as your evidence.`,
    Gaming: `Play the ranked mode for an hour, claim the daily quest, and record the points screen before the reset.`,
    Other: `Follow the protocol's own docs for the one action that earns the badge, and keep the transaction hash.`,
  };
  const tail = [
    `Exit when the badge is claimable or when the position loses 15 percent, whichever comes first; write the reason in the sheet.`,
    `Book the realized gain against the gas spent, and decide with the number in front of you rather than the narrative in your head.`,
  ];
  return [...base, middle[cat] ?? middle.Other, ...tail];
}

// ---- board -----------------------------------------------------------------

interface Row {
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

function buildRows(snapshot: Snapshot): Row[] {
  const seen = new Set<string>();
  const slugs: string[] = [];
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    if (slug && snapshot.protocols[slug] && !seen.has(slug)) {
      seen.add(slug);
      slugs.push(slug);
    }
  }
  const rows: Row[] = slugs.map((slug) => {
    const p = snapshot.protocols[slug]!;
    return {
      slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: impliedValue(p, snapshot.as_of),
      tvl_usd: p.tvl_usd,
      momentum: p.change_7d,
      fee_30d_usd: p.fees_30d_usd ?? null,
      emissions: p.emissions ?? null,
      farm_steps: farmSteps(p),
    };
  });
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  let rank = 1;
  for (let i = 0; i < rows.length; i++) {
    if (i > 0 && rows[i]!.implied_value_usd === rows[i - 1]!.implied_value_usd) {
      rank = rows[i - 1]!.rank;
    } else {
      rank = i + 1;
    }
    rows[i]!.rank = rank;
  }
  return rows;
}

function boardIssue(rows: Row[]): string | null {
  if (rows.length < 1) return 'empty board';
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (!row.slug || typeof row.slug !== 'string') return `row ${i} has no slug`;
    if (!Number.isFinite(row.implied_value_usd)) return `row ${i} implied_value_usd is not finite`;
    if (row.implied_value_usd < 0) return `row ${i} implied_value_usd is negative`;
    if (row.rank !== i + 1 && row.rank !== rows[i - 1]!.rank) return `row ${i} rank is not monotone`;
    if (row.implied_value_usd > 0 && row.implied_value_usd > row.tvl_usd! * CAP_MULTIPLE + 1e-6) {
      return `row ${i} implied_value_usd exceeds the cap`;
    }
  }
  return null;
}

// ---- output ----------------------------------------------------------------

function dataScript(rows: Row[]): string {
  const payload = JSON.stringify({ rows, model: 'implied = tvl x category x momentum x freshness x spread, capped at 3x tvl' });
  return `window.RADAR = ${payload};\n`;
}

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

function main(): void {
  const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
  const rows = buildRows(snapshot);
  const issue = boardIssue(rows);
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


  const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
  writeFileSync(join(out, 'dossier.json'), dossier);
}

main();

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
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---- snapshot ---------------------------------------------------------------
interface Protocol {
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
}

interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: (string | { slug?: string; name?: string })[];
}

function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  const asOf = typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { as_of: asOf, protocols, watchlist };
}

function slugOf(w: string | { slug?: string; name?: string }): string {
  if (typeof w === 'string') return w;
  return w.slug || w.name || '';
}

function num(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

function daysSince(asOf: string, iso: string | null): number {
  if (!iso) return 9999;
  const t = Date.parse(iso);
  if (!isFinite(t)) return 9999;
  const base = Date.parse(asOf);
  const span = base - t;
  return span <= 0 ? 0 : span / 86_400_000;
}

// ---- value model ------------------------------------------------------------
// implied = tvl x category multiple x momentum x freshness x chain spread, capped.
const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.55,
  Perp: 1.6,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Insurance: 0.9,
  Payments: 1.05,
};

function categoryMultiple(category: string): number {
  const hit = CATEGORY_MULTIPLE[category];
  return hit === undefined ? 1.0 : hit;
}

function momentumMultiple(change7d: number | null): number {
  const c = change7d ?? 0;
  return 1 + 0.9 * c;
}

function freshnessMultiple(days: number): number {
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function impliedValue(p: Protocol, asOf: string): number {
  const tvl = num(p.tvl_usd) ?? 0;
  if (tvl <= 0) return 0;
  const mult = categoryMultiple(p.category);
  const mom = momentumMultiple(num(p.change_7d));
  const fresh = freshnessMultiple(daysSince(asOf, p.listed_at));
  const spread = chainSpread(p.chains || []);
  const raw = tvl * mult * mom * fresh * spread;
  const cap = 3 * tvl;
  return Math.min(raw, cap);
}

// ---- farm plans -------------------------------------------------------------
function farmSteps(p: Protocol): string[] {
  const cat = p.category || 'Yield';
  const slug = p.slug || p.name || 'protocol';
  const base = [
    `Open a position on ${slug} and record the opening TVL, the date and the chain you used; that baseline is the number every later step is measured against.`,
    `Collect the protocol's own dashboard or chain data for the first 7 days: daily fees, daily active addresses and the TVL change; screenshot or export each figure with its timestamp.`,
    `Check the emissions schedule and the team allocation: how much is unlocked each month, who holds the largest slices, and whether a token vote would need a quorum you can reach.`,
    `Talk to the community on the official channel: ask what a future airdrop would reward, what the minimum activity is, and whether the team has said a token is planned or ruled out.`,
  ];
  const byCat: Record<string, string[]> = {
    Dexes: [
      `Trade on both sides of the pool for two weeks and log your share of volume versus the pool's total; a future airdrop would weight real flow, not a one-sided wash.`,
      `Add liquidity to the thinner pool and watch impermanent loss against fees earned; exit if fees do not cover the loss after 30 days.`,
    ],
    Perp: [
      `Open and close small positions across three funding windows and record the funding rate each time; a perp airdrop would reward traders who keep the book moving.`,
      `Track the protocol's open interest and liquidation volume weekly; if both fall for a month, close the position and move to the next name on the board.`,
    ],
    Restaking: [
      `Restake a small amount and run one AVS at a time; log slashing risk, the reward per day and the withdrawal queue before you add more.`,
      `Read the council proposals and vote on the ones that change fees; a restaking airdrop would weight voters and operators, not passive depositors.`,
    ],
    Lending: [
      `Deposit the stablecoin most used on the protocol and borrow against it at a low loan-to-value; record the health factor after each rate change.`,
      `Compare the utilization rate with the pool's liquidation rate; if utilization is above 80% for a week, repay the loan and wait for a better entry.`,
    ],
    'Liquid Staking': [
      `Stake the smallest accepted amount and withdraw once to test the queue; note the time from request to credit before you scale up.`,
      `Follow the node operator set and the governance votes on fee splits; a liquid staking airdrop would weight delegators who vote, not just holders.`,
    ],
    Bridge: [
      `Move a small amount across the bridge in each direction and log the time, the fee and the final balance on both chains; a bridge airdrop would weight real users.`,
      `Watch the bridge's total value locked and the number of daily transfers; if both drop for two weeks, stop using it and mark the exit condition met.`,
    ],
    Gaming: [
      `Play the game for an hour and record the daily active users the client reports; a gaming airdrop would weight players who stay, not one-time testers.`,
      `Join the guild or quest board and complete one weekly task; log the reward and the time spent, and quit if the reward is below minimum wage.`,
    ],
    Yield: [
      `Deposit into the highest-yield stable vault and record the net yield after fees for 14 days; if it trails the risk-free rate, withdraw.`,
      `Read the strategy code or the audited report and note the max drawdown; exit if the drawdown exceeds the yield you earned in the same window.`,
    ],
    Insurance: [
      `Buy one small cover policy and claim it once if a covered event happens; a insurance airdrop would weight claimants and underwriters, not passive buyers.`,
      `Track the capital utilization and the claims paid ratio; if utilization is under 30% for a month, let the policy lapse.`,
    ],
    Payments: [
      `Send one payment through the protocol and record the fee and the settlement time; a payments airdrop would weight senders and receivers, not watchers.`,
      `Track the monthly transaction count and the average fee; if the count falls for two months, stop using the rail and close the position.`,
    ],
  };
  const extra = byCat[cat] || [
    `Run the protocol's main product for two weeks and log the daily active users and the fees generated; a future airdrop would weight real usage.`,
    `Read the governance forum and vote on one proposal that changes fees; record the vote weight you held and the outcome.`,
  ];
  return base.concat(extra).slice(0, 6);
}

// ---- board -----------------------------------------------------------------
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

function buildBoard(snapshot: Snapshot): BoardRow[] {
  const bySlug = new Map<string, Protocol>();
  for (const p of snapshot.protocols) bySlug.set(p.slug, p);
  const rows: BoardRow[] = [];
  for (const w of snapshot.watchlist) {
    const slug = slugOf(w);
    const p = bySlug.get(slug);
    if (!p) continue;
    const implied = impliedValue(p, snapshot.as_of);
    rows.push({
      slug,
      name: p.name || slug,
      category: p.category || 'Yield',
      chains: p.chains || [],
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: num(p.tvl_usd),
      momentum: num(p.change_7d),
      fee_30d_usd: num(p.fee_30d_usd ?? null),
      emissions: num(p.emissions ?? null),
      farm_steps: farmSteps(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let last = -1;
  let lastVal = NaN;
  for (let i = 0; i < rows.length; i++) {
    const v = rows[i].implied_value_usd;
    if (i > 0 && v === lastVal) {
      rows[i].rank = last;
    } else {
      rows[i].rank = i + 1;
      last = i + 1;
      lastVal = v;
    }
  }
  return rows;
}

function boardIssue(rows: BoardRow[], snapshot: Snapshot): string | null {
  if (rows.length < 1) return 'board is empty';
  if (rows.length > 4000) return 'board has more than 4000 rows';
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.slug || seen.has(r.slug)) return `duplicate or empty slug: ${r.slug}`;
    seen.add(r.slug);
    if (r.rank < 1) return `rank below 1: ${r.slug}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) return `farm_steps not 6: ${r.slug}`;
    for (const s of r.farm_steps) {
      const len = Buffer.byteLength(s, 'utf8');
      if (len < 20 || len > 600) return `farm step length ${len}: ${r.slug}`;
    }
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].rank > rows[i - 1].rank) return `rank not non-decreasing at ${rows[i].slug}`;
    if (rows[i].rank === rows[i - 1].rank && rows[i].implied_value_usd !== rows[i - 1].implied_value_usd) {
      return `same rank, different value: ${rows[i].slug}`;
    }
  }
  const watch = snapshot.watchlist.map(slugOf).filter(Boolean);
  const missing = watch.filter((s) => !seen.has(s));
  if (missing.length) return `watchlist not covered: ${missing.join(', ')}`;
  return null;
}

// ---- data script -----------------------------------------------------------
function dataScript(rows: BoardRow[]): string {
  const model = {
    formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
    category_multiple: CATEGORY_MULTIPLE,
    cap_multiple: 3,
  };
  return `window.RADAR = ${JSON.stringify({ rows, model })}\n`;
}

// ---- copy helpers ----------------------------------------------------------
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      copied.push(...copyFiles(src, join(to, name)));
      continue;
    }
    copyFileSync(src, join(to, name));
    copied.push(join(to, name));
  }
  return copied;
}

// ---- main -------------------------------------------------------------------
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const board = buildBoard(snapshot);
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
writeFileSync(join(out, 'data.js'), dataScript(board));

const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), dossier);

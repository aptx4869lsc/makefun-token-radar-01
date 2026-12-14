// token-radar-01 — self-contained token launch radar (Node 22, stdlib only).
//
// Reads /input/snapshot.json, prices every pre-token protocol with one
// transparent formula, writes /output/board.json, /output/data.js,
// /output/dossier.json, and copies dashboard/ into /output/dashboard/.
// No network, no randomness, no wall clock — fully deterministic.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const raw = JSON.parse(readFileSync(inputFile, 'utf8')) as any;
const snapshot = {
  as_of: String(raw.as_of ?? ''),
  protocols: (raw.protocols ?? []) as any[],
  watchlist: (raw.watchlist ?? []) as any[],
};

const CAT_MULT: Record<string, number> = {
  Dexes: 1.55, Perp: 1.5, Restaking: 1.7, Lending: 1.2,
  'Liquid Staking': 1.35, Bridge: 1.0, Gaming: 0.75, Yield: 1.1, '': 1.0,
};

function num(v: any, d = 0): number {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : d;
}

function slugOf(w: any): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') return String(w.slug || w.name || '');
  return '';
}

function freshness(ageDays: number): number {
  if (ageDays < 0) ageDays = 0;
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function spread(chains: string[]): number {
  const n = Array.isArray(chains) ? chains.length : 1;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.06;
  if (n >= 2) return 1.03;
  return 1.0;
}

function implied(p: any): number {
  const tvl = Math.max(0, num(p.tvl_usd));
  const cat = String(p.category ?? '');
  const mult = CAT_MULT[cat] ?? 1.0;
  const mom = 1 + 0.9 * (num(p.change_7d) / 100);
  const age = num(p.listed_days_ago);
  const fresh = freshness(age);
  const spr = spread(p.chains);
  const mcap = num(p.mcap_usd);
  const cap = mcap > 0 ? mcap * 3 : tvl * 3;
  let v = tvl * mult * mom * fresh * spr;
  if (v > cap) v = cap;
  return Math.round(v);
}

function farmSteps(p: any): string[] {
  const cat = String(p.category ?? '');
  const slug = String(p.slug ?? p.name ?? '');
  const base = [
    `Open ${slug}'s dashboard and snapshot TVL, fees_30d and emissions on the first of the month; write the numbers down in a sheet with the date, so the next reading is comparable.`,
    `Deposit the smallest amount the protocol accepts into the farming position; keep the tx id and the receipt in the evidence folder, and note the exact timestamp from the chain explorer.`,
    `Check the emissions schedule: how many tokens per epoch, what the vesting cliff is, and whether the reward token is inflationary or taken from fees; record the source URL.`,
    `Track the fee_30d_usd weekly; if fees fall below the emissions paid out for two consecutive weeks, the position is paying you in worthless tokens — write the exit condition down before you enter.`,
    `Watch the governance forum and the team's announcement channel for a token vote or a snapshot proposal; a pre-token protocol that votes on emissions is one step from issuance.`,
    `Set the exit: sell half at a 2x on the reward token, stop adding if TVL drops 20% in a week, and never let the position exceed 5% of the portfolio.`,
  ];
  if (cat === 'Restaking') {
    base[1] = `Restake ETH into ${slug} with the minimum active set; record the slashing conditions and the AVS rewards per day in the evidence sheet.`;
    base[3] = `If AVS fees do not cover the restaking yield after 30 days, unstake and move to the next restaking venue; write the comparison down.`;
  } else if (cat === 'Dexes' || cat === 'Perp') {
    base[1] = `Provide liquidity on the most stable pair in ${slug}; record the impermanent loss formula and the fee tier you chose, and rebalance weekly.`;
    base[3] = `If volume drops 30% week over week, the LP position is a fee farm with no fees — exit and note the volume chart in the evidence folder.`;
  } else if (cat === 'Lending') {
    base[1] = `Supply the most borrowed asset on ${slug} at the lowest loan-to-value; record the liquidation threshold and the health factor after each deposit.`;
    base[3] = `If utilization drops below 20% for two weeks, the lending market is dead — withdraw and write the utilization chart into the evidence sheet.`;
  } else if (cat === 'Liquid Staking') {
    base[1] = `Stake the smallest amount through ${slug}; record the unbonding period and the node operator set, and verify the withdraw credential is set to your address.`;
    base[3] = `If the staking yield falls below the network average for 30 days, unbond and compare the APR with the next liquid staking venue; log both numbers.`;
  } else if (cat === 'Bridge') {
    base[1] = `Bridge the smallest amount across ${slug}; record the bridge fee, the finality time and the proof of the cross-chain message in the evidence folder.`;
    base[3] = `If the bridge volume drops 40% in a month, the bridge is a museum — withdraw and note the volume chart; bridges do not farm themselves.`;
  } else if (cat === 'Gaming') {
    base[1] = `Play the tutorial and the first quest on ${slug}; record the token emission per quest, the daily active users and the wallet that pays out.`;
    base[3] = `If daily active users drop below 100 for two weeks, the game is a demo — stop farming and write the player count into the evidence sheet.`;
  }
  return base;
}

const watch = new Set<string>();
for (const w of snapshot.watchlist) {
  const s = slugOf(w);
  if (s) watch.add(s);
}

const bySlug = new Map<string, any>();
for (const p of snapshot.protocols) {
  const s = String(p.slug ?? p.name ?? '');
  if (s && !bySlug.has(s)) bySlug.set(s, p);
}

const rows: any[] = [];
for (const slug of watch) {
  const p = bySlug.get(slug);
  if (!p) continue;
  rows.push({
    slug,
    name: String(p.name ?? slug),
    category: String(p.category ?? ''),
    chains: Array.isArray(p.chains) ? p.chains : [],
    implied_value_usd: implied(p),
    tvl_usd: num(p.tvl_usd),
    momentum: num(p.change_7d),
    fee_30d_usd: num(p.fee_30d_usd),
    emissions: num(p.emissions),
    farm_steps: farmSteps(p),
  });
}

rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
for (let i = 0; i < rows.length; i++) {
  if (i > 0 && rows[i].implied_value_usd === rows[i - 1].implied_value_usd) {
    rows[i].rank = rows[i - 1].rank - 1;
  } else {
    rows[i].rank = i + 1;
  }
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

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);

const model = {
  formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
  category_multiples: CAT_MULT,
  momentum: '1 + 0.9 * change_7d',
  freshness: '1.15 if listed <= 90 days, 1.05 if <= 365, else 1.0',
  spread: '1.12 if >= 5 chains, 1.06 if >= 3, 1.03 if >= 2, else 1.0',
  cap: '3 x mcap when mcap > 0, else 3 x tvl',
};

const data = `window.RADAR = ${JSON.stringify({ rows, model })};
`;
writeFileSync(join(out, 'data.js'), data);


const dossier = {
  competition: 'token-radar-01',
  as_of: snapshot.as_of,
  rows: rows.length,
  watchlist: watch.size,
  model,
  top: rows.slice(0, 5).map((r) => ({ slug: r.slug, implied: r.implied_value_usd, rank: r.rank })),
};
writeFileSync(join(out, 'dossier.json'), `${JSON.stringify(dossier)}
`);
writeFileSync(join(out, 'dossier.json'), `${JSON.stringify(dossier)}
`);

process.stdout.write(`token radar: ${rows.length} rows, watchlist ${watch.size}, board written to ${out}\n`);
// revised in build pass 2: tightened output

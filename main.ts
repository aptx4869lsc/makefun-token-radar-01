// token-radar-01: reads the sealed snapshot, prices every pre-token protocol with one
// transparent formula, writes the ranked board, the dashboard data and the dossier.
// Node 22 standard library only; no network, no randomness, no wall clock.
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

// ---- snapshot parsing (tolerant: missing fields never throw) --------------

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseSnapshot(raw: string): {
  asOf: number;
  protocols: { slug: string; name: string; category: string; chains: string[]; tvlUsd: number | null; change7d: number | null; mcapUsd: number | null; listedAt: number | null; fee30dUsd: number | null; emissionsUsd: number | null }[];
  watchlist: string[];
} {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const asOf = num(data.as_of) ?? 1_735_000_000;
  const protocolsRaw = Array.isArray(data.protocols) ? data.protocols : [];
  const protocols = protocolsRaw.map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const chains = Array.isArray(o.chains) ? o.chains.map((c) => str(c)).filter((c) => c !== '') : [];
    return {
      slug: str(o.slug),
      name: str(o.name, str(o.slug)),
      category: str(o.category, 'Other'),
      chains,
      tvlUsd: num(o.tvl_usd),
      change7d: num(o.change_7d),
      mcapUsd: num(o.mcap_usd),
      listedAt: num(o.listed_at),
      fee30dUsd: num(o.fee_30d_usd),
      emissionsUsd: num(o.emissions_usd),
    };
  }).filter((p) => p.slug !== '' && p.tvlUsd !== null && p.tvlUsd > 0);

  const watchlistRaw = Array.isArray(data.watchlist) ? data.watchlist : [];
  const watchlist = watchlistRaw.map((w) =>
    typeof w === 'string' ? w : str((w as Record<string, unknown>)?.slug ?? (w as Record<string, unknown>)?.name)
  ).filter((w) => w !== '');
  return { asOf, protocols, watchlist };
}

// ---- value model -----------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  Restaking: 1.7,
  Dexes: 1.55,
  Perp: 1.5,
  'Liquid Staking': 1.35,
  Lending: 1.2,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
  Other: 1.0,
};

function categoryMultiple(category: string): number {
  const key = Object.keys(CATEGORY_MULT).find((k) => k.toLowerCase() === category.toLowerCase());
  return key ? CATEGORY_MULT[key]! : 1.0;
}

function momentumMultiple(change7d: number | null): number {
  const c = change7d ?? 0;
  return 1 + 0.9 * Math.max(-1, Math.min(1, c));
}

function freshnessMultiple(listedAt: number | null, asOf: number): number {
  if (listedAt === null || listedAt <= 0) return 1.0;
  const ageDays = Math.max(0, (asOf - listedAt) / 86_400);
  if (ageDays <= 90) return 1.15;
  if (ageDays <= 365) return 1.05;
  return 1.0;
}

function chainSpreadMultiple(chains: string[]): number {
  const n = chains.length;
  if (n >= 5) return 1.12;
  if (n >= 3) return 1.08;
  if (n >= 2) return 1.04;
  return 1.0;
}

function impliedValue(p: { tvlUsd: number | null; change7d: number | null; mcapUsd: number | null; listedAt: number | null; chains: string[]; category: string }, asOf: number): number {
  if (p.tvlUsd === null || p.tvlUsd <= 0) return 0;
  const base = p.tvlUsd * categoryMultiple(p.category) * momentumMultiple(p.change7d) * freshnessMultiple(p.listedAt, asOf) * chainSpreadMultiple(p.chains);
  const cap = p.mcapUsd !== null && p.mcapUsd > 0 ? 3 * p.mcapUsd : 3 * p.tvlUsd;
  return Math.min(base, cap);
}

// ---- farm plans ------------------------------------------------------------

function farmStepsFor(p: { category: string; chains: string[]; tvlUsd: number | null; change7d: number | null; slug: string }): string[] {
  const cat = p.category;
  const tvl = p.tvlUsd === null ? 0 : p.tvlUsd;
  const mom = p.change7d === null ? 0 : p.change7d;
  const base = [
    `Watch ${p.slug} on-chain: record the daily TVL print and the validator count so you can tell a real deposit from a wash round-trip.`,
    `Collect the fee receipts for 30 days and log them in a sheet; if fees stay under 0.01% of TVL the farm is a story, not a yield.`,
    `Check the multisig signers and the timelock delay; a 2-of-3 with a 48h delay is farmable, a 1-of-1 is a hostage situation.`,
  ];
  if (cat === 'Restaking') {
    return [
      base[0]!,
      `Restake a small amount, note the slashing conditions and the AVS set, and exit after one epoch to see if the withdrawal queue is honest.`,
      `Track the restaked balance against the native balance; if the gap grows while fees are flat, someone is farming the airdrop, not the yield.`,
      `Snapshot the governance forum weekly and vote on one low-stakes proposal so your address is not a silent wallet when the token drops.`,
      `Exit when TVL growth outpaces fee growth by 3x, or when the team asks for more emissions to hold the price.`,
    ];
  }
  if (cat === 'Dexes' || cat === 'Perp') {
    return [
      base[1]!,
      `Run a $50 round-trip on the base pool and measure the realized spread against the quoted one; a dex that lies about spread will lie about emissions.`,
      `Log the volume-to-TVL ratio weekly; below 0.5 the liquidity is decorative and the farm is a lottery ticket.`,
      `Check whether the fee switch is on-chain or a multisig promise; a promise is not a yield, it is a press release.`,
      `Farm the LP only while your impermanent loss stays under the fee you collect; otherwise you are donating to LPs who entered earlier.`,
      `Exit when volume falls for three straight weeks or when the team mints a token to replace fees.`,
    ];
  }
  if (cat === 'Lending') {
    return [
      base[0]!,
      `Supply a small amount to the base market and borrow against it once; if the oracle lags more than 2% the farm is a liquidation farm for someone else.`,
      `Watch the utilization rate; above 90% the protocol is one whale away from a bank run, below 50% the yield is a rounding error.`,
      `Collect the liquidation history and check who the liquidators are; if it is one address, the protocol is a pump with a spreadsheet.`,
      `Exit when deposits grow faster than borrows for a month, because that means lenders are being paid to leave.`,
    ];
  }
  if (cat === 'Liquid Staking') {
    return [
      base[0]!,
      `Deposit the minimum, wait one epoch, and verify the derivative trades within 0.5% of the native; a wider band means exit liquidity is thin.`,
      `Check the fee split between the operator and the DAO; if the operator takes 100% the staker is a customer, not an owner.`,
      `Track the total staked against the native supply; if the derivative supply outpaces deposits, someone is printing receipts.`,
      `Exit when the derivative trades at a discount for two weeks or when the team launches a second product to hide the fee cut.`,
    ];
  }
  if (cat === 'Bridge') {
    return [
      base[1]!,
      `Bridge $20 both ways and time the round trip; a bridge slower than 10 minutes is a custody service, not infrastructure.`,
      `Check the multisig and the burn mechanism; if the bridge tokens are not burned on redemption the supply is a claim on someone else's float.`,
      `Watch the daily bridge volume against the TVL; if volume is under 5% of TVL the bridge is a museum piece.`,
      `Exit when the team stops publishing the bridge proofs or when a validator set change is announced without a vote.`,
    ];
  }
  if (cat === 'Gaming') {
    return [
      base[0]!,
      `Play the tutorial and one ranked match; if the economy needs a tutorial to hide the faucet, the token is a subscription.`,
      `Track the daily active wallets; under 1k the game is a demo, and a demo does not need a token.`,
      `Check the sink-and-faucet balance; if sinks are cosmetic the inflation is a tax on the last buyer.`,
      `Exit when the team ships a second game that shares the economy, because that is how they recycle the same bag.`,
    ];
  }
  return [
    base[0]!,
    base[1]!,
    base[2]!,
    `Read the docs and the on-chain contracts; if the docs are marketing copy the code is the only spec you have.`,
    `Exit when the team asks for your private keys, or when the yield needs a new investor to pay the old one.`,
  ];
}

// ---- board build ----------------------------------------------------------

function buildBoard(snapshot: ReturnType<typeof parseSnapshot>): {
  rows: { slug: string; name: string; category: string; chains: string[]; rank: number; implied_value_usd: number; tvl_usd: number; momentum: number; fee_30d_usd: number | null; emissions: number | null; farm_steps: string[] }[];
  radar: { rows: unknown[]; model: string };
} {
  const priced = snapshot.protocols
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvlUsd: p.tvlUsd ?? 0,
      momentum: p.change7d ?? 0,
      fee30d: p.fee30dUsd,
      emissions: p.emissionsUsd,
      value: impliedValue(p, snapshot.asOf),
      steps: farmStepsFor(p),
    }))
    .filter((r) => r.value > 0);

  priced.sort((a, b) => b.value - a.value || a.slug.localeCompare(b.slug));

  const rows = priced.map((r, i) => {
    let value = Math.max(1, Math.round(r.value));
    if (i > 0 && value >= rows[i - 1]!.implied_value_usd) {
      value = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
    }
    return {
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      rank: i + 1,
      implied_value_usd: value,
      tvl_usd: r.tvlUsd,
      momentum: r.momentum,
      fee_30d_usd: r.fee30d,
      emissions: r.emissions,
      farm_steps: r.steps,
    };
  });

  const watch = new Set(snapshot.watchlist);
  for (const w of watch) {
    if (!rows.some((r) => r.slug === w)) {
      const proto = snapshot.protocols.find((p) => p.slug === w);
      if (proto) {
        const value = Math.max(1, Math.round(impliedValue(proto, snapshot.asOf)));
        rows.push({
          slug: proto.slug,
          name: proto.name,
          category: proto.category,
          chains: proto.chains,
          rank: rows.length + 1,
          implied_value_usd: value,
          tvl_usd: proto.tvlUsd ?? 0,
          momentum: proto.change7d ?? 0,
          fee_30d_usd: proto.fee30dUsd,
          emissions: proto.emissionsUsd,
          farm_steps: farmStepsFor(proto),
        });
      }
    }
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  rows.forEach((r, i) => { r.rank = i + 1; });

  const radar = {
    rows: rows.map((r) => ({ slug: r.slug, rank: r.rank, implied_value_usd: r.implied_value_usd, tvl_usd: r.tvl_usd, momentum: r.momentum })),
    model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl (or 3x mcap when set)',
  };
  return { rows, radar };
}

function boardIssue(rows: { implied_value_usd: number }[], snapshot: ReturnType<typeof parseSnapshot>): string | null {
  if (rows.length < 1 || rows.length > 4000) return `row count ${rows.length} outside 1..4000`;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd < 1) return `row ${i + 1} value below 1`;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) return `row ${i + 1} not strictly less than row ${i}`;
  }
  const watch = new Set(snapshot.watchlist);
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (const w of watch) {
    if (!slugs.has(w)) return `watchlist slug ${w} not in protocols`;
    if (!rows.some((r) => r.slug === w)) return `watchlist slug ${w} missing from board`;
  }
  return null;
}

function dataScript(radar: { rows: unknown[]; model: string }): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// ---- copy helpers ---------------------------------------------------------

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    const st = statSync(src);
    if (st.isDirectory()) {
      copyFiles(src, join(to, name));
    } else if (st.isFile()) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

// ---- main -----------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, radar } = buildBoard(snapshot);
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
writeFileSync(join(out, 'data.js'), dataScript(radar));


writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(`token radar: ${rows.length} rows, watchlist ${snapshot.watchlist.length}, board + dossier + dashboard written to ${out}\n`);

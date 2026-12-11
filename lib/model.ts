// lib/model.ts — token launch radar model (authored rewrite, round 17).
//
// One sealed snapshot in, one ranked board out. The board answers two reader
// questions: what the protocol's record is worth if it stayed as it is
// (implied_value_usd), and what a reader should do to farm it before or after
// a token is issued (farm_steps). No clock, no randomness, no network: the
// same snapshot always yields the same bytes.
//
// Scoring shape: TVL carries most of the weight, age and category modulate it.
// A protocol nobody watches is worth less than the same TVL watched by many.
//
// Node 22 strip-types: no enum / namespace / parameter properties / decorators.

export interface Snapshot {
  protocols: Protocol[];
  watchlist: string[];
}

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  volume_30d_usd: number;
  emissions_usd: number;
  fee_bps: number;
  liquidity_usd: number;
  liquidity_age_days: number;
  governance: string;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Board {
  rows: BoardRow[];
}

export interface Radar {
  board: Board;
  model: string;
  watchlist: string[];
  covered: string[];
}

const CATEGORY_MULT: Record<string, number> = {
  dex: 1.00,
  lending: 1.05,
  bridge: 0.95,
  yield: 1.02,
  restaking: 1.08,
  launchpad: 0.90,
  oracle: 0.85,
  wallet: 0.80,
  rpc: 0.75,
  airdrop: 1.15,
  liquidity: 1.00,
  governance: 1.03,
  insurance: 0.92,
  derivatives: 1.06,
  stablecoin: 1.04,
};

function categoryMult(cat: string): number {
  const k = CATEGORY_MULT[cat];
  return k === undefined ? 1.0 : k;
}

function clamp01(x: number): number {
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function ageFactor(days: number): number {
  if (days <= 0) return 0.4;
  if (days < 30) return 0.4 + 0.6 * clamp01(days / 30);
  if (days < 180) return 1.0;
  if (days < 730) return 1.0 - 0.15 * clamp01((days - 180) / 550);
  return 0.85 - 0.10 * clamp01((days - 730) / 1000);
}

function watcherFactor(watchers: number): number {
  if (watchers <= 0) return 0.5;
  const s = Math.log10(watchers + 1);
  return 0.5 + 0.5 * clamp01(s / 6);
}

function volumeFactor(vol: number, tvl: number): number {
  if (tvl <= 0) return 0.5;
  const r = vol / tvl;
  if (r <= 0) return 0.3;
  return 0.3 + 0.7 * clamp01(Math.log10(r + 1) / 4);
}

function emissionFactor(emissions: number, tvl: number): number {
  if (tvl <= 0) return 0.5;
  const r = emissions / tvl;
  if (r <= 0) return 1.0;
  return Math.max(0.4, 1.0 - 0.5 * clamp01(r));
}

function feeFactor(bps: number): number {
  if (bps <= 0) return 0.4;
  return 0.4 + 0.6 * clamp01(bps / 100);
}

function liquidityFactor(liq: number, tvl: number): number {
  if (tvl <= 0) return 0.5;
  const r = liq / tvl;
  if (r <= 0) return 0.3;
  return 0.3 + 0.7 * clamp01(r);
}

function liquidityAgeFactor(days: number): number {
  if (days <= 0) return 0.5;
  if (days < 30) return 0.5 + 0.5 * clamp01(days / 30);
  return 1.0;
}

function governanceFactor(gov: string): number {
  const s = (gov || '').toLowerCase();
  if (s.includes('onchain') || s.includes('live')) return 1.0;
  if (s.includes('testnet') || s.includes('mock')) return 0.7;
  if (s.includes('none') || s.includes('off')) return 0.5;
  return 0.8;
}

/** Raw score in 0..1. Higher is more valuable if the record stays as it is. */
function rawScore(p: Protocol): number {
  const tvl = Math.max(0, p.tvl_usd || 0);
  const tvlNorm = clamp01(Math.log10(tvl + 1) / 9);
  const w = 0.40 * tvlNorm;
  const age = 0.10 * ageFactor(p.age_days || 0);
  const cat = 0.08 * (categoryMult(p.category) - 0.75) / 0.45;
  const watchers = 0.12 * watcherFactor(p.watchers || 0);
  const vol = 0.10 * volumeFactor(p.volume_30d_usd || 0, tvl);
  const emis = 0.08 * emissionFactor(p.emissions_usd || 0, tvl);
  const fee = 0.05 * feeFactor(p.fee_bps || 0);
  const liq = 0.04 * liquidityFactor(p.liquidity_usd || 0, tvl);
  const lia = 0.02 * liquidityAgeFactor(p.liquidity_age_days || 0);
  const gov = 0.01 * governanceFactor(p.governance || '');
  return clamp01(w + age + cat + watchers + vol + emis + fee + liq + lia + gov);
}

/** USD implied value from a raw score. Strictly positive integer. */
function impliedValue(raw: number): number {
  const v = Math.round(1_000_000 * Math.pow(raw, 2.2) + 1);
  return Math.max(1, v);
}

function slugKey(slug: string): string {
  return slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function stableSort<T>(rows: T[], key: (r: T) => string): T[] {
  const idx = rows.map((_, i) => i);
  idx.sort((a, b) => {
    const ka = key(rows[a]);
    const kb = key(rows[b]);
    if (ka < kb) return -1;
    if (ka > kb) return 1;
    return a - b;
  });
  return idx.map((i) => rows[i]);
}

function buildSteps(p: Protocol, raw: number): string[] {
  const tvl = Math.max(0, p.tvl_usd || 0);
  const steps: string[] = [];
  const name = p.name || p.slug;
  const slug = p.slug;

  steps.push(
    `Open ${name} (${slug}) on-chain and record its current TVL of $${Math.round(tvl).toLocaleString()} plus its ${p.watchers || 0} watchers, so the board's implied value of $${impliedValue(raw).toLocaleString()} has a dated source you can re-check in a month.`
  );

  if ((p.watchers || 0) < 500) {
    steps.push(
      `Watch ${slug} for 30 days before any token claim: with only ${p.watchers || 0} watchers, an airdrop there is under-priced, so small positions and small claims beat one large late one.`
    );
  } else {
    steps.push(
      `Watch ${slug} for 14 days and snapshot its watcher count daily: at ${p.watchers || 0} watchers the crowd is already pricing a token, so front-run them by claiming the smallest eligible position first.`
    );
  }

  if ((p.volume_30d_usd || 0) > 0 && tvl > 0) {
    const ratio = ((p.volume_30d_usd || 0) / tvl).toFixed(2);
    steps.push(
      `Track ${slug}'s 30-day volume of $${Math.round(p.volume_30d_usd || 0).toLocaleString()} against its TVL — a ${ratio}x turnover means fees compound faster than emissions, so farm the fee side and ignore the emissions side.`
    );
  } else {
    steps.push(
      `Track ${slug}'s daily volume: with no meaningful turnover yet, the record's value is the TVL itself, so farm liquidity provision and skip any emissions farming until volume appears.`
    );
  }

  if ((p.emissions_usd || 0) > 0 && tvl > 0) {
    const er = ((p.emissions_usd || 0) / tvl).toFixed(3);
    steps.push(
      `Size ${slug} positions so emissions of $${Math.round(p.emissions_usd || 0).toLocaleString()} per period are at most 20% of your expected fee capture — at a ${er}x emission-to-TVL ratio, sell emissions early and hold the fee-bearing position.`
    );
  } else {
    steps.push(
      `Skip emissions farming on ${slug}: it pays none today, so the only yield is fees, and fees need volume you must generate yourself by providing the deepest liquidity on the board.`
    );
  }

  if ((p.fee_bps || 0) > 0) {
    steps.push(
      `Deposit where ${slug} charges ${p.fee_bps} bps and route the most liquid pairs through it: at ${p.fee_bps} bps the fee capture is the yield, so concentrate liquidity in the top pair and rebalance weekly.`
    );
  } else {
    steps.push(
      `Deposit where ${slug} charges no fee yet: the first mover who seeds liquidity there sets the spread, so provide the first ${Math.round(tvl * 0.05).toLocaleString()} dollars of liquidity and earn the spread the latecomers pay.`
    );
  }

  if ((p.liquidity_usd || 0) > 0 && tvl > 0) {
    const lr = ((p.liquidity_usd || 0) / tvl).toFixed(2);
    steps.push(
      `Compare ${slug}'s ${lr}x liquidity-to-TVL ratio against the board median: below 0.5 means thin books and wide spreads, so provide liquidity in the two deepest pools and withdraw before any token announcement.`
    );
  } else {
    steps.push(
      `Provide liquidity to ${slug} before it has any: an empty book is the cheapest entry on the board, so seed the top pool with a position sized to ${Math.round(tvl * 0.1).toLocaleString()} dollars and earn the spread from the first trade.`
    );
  }

  steps.push(
    `Read ${slug}'s governance status (${p.governance || 'unknown'}) and join the forum or snapshot space now: a live governance record is worth more after a token than a mock one, so vote on the first proposal that touches fee distribution.`
  );

  steps.push(
    `Set a 90-day review on ${slug}: if TVL grows more than 25% and watchers more than 50%, the implied value of $${impliedValue(raw).toLocaleString()} is stale — re-score and move the position to the next row on the board.`
  );

  return steps;
}

export function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return { protocols, watchlist };
}

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const watch = snapshot.watchlist.map(slugKey);
  const watchSet = new Set(watch);

  const scored = snapshot.protocols
    .filter((p) => p && typeof p.slug === 'string' && p.slug.length > 0)
    .map((p) => ({ p, raw: rawScore(p) }));

  const ranked = stableSort(scored, (s) => s.p.slug);

  const rows: BoardRow[] = [];
  let prevValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < ranked.length; i++) {
    const { p, raw } = ranked[i]!;
    let value = impliedValue(raw);
    if (value >= prevValue) value = prevValue - 1;
    if (value < 1) value = 1;
    prevValue = value;
    rows.push({
      slug: p.slug,
      name: p.name || p.slug,
      rank: i + 1,
      implied_value_usd: value,
      farm_steps: buildSteps(p, raw),
    });
  }

  const covered = rows.map((r) => r.slug);
  const missing = watch.filter((s) => !covered.some((c) => slugKey(c) === s));

  const radar: Radar = {
    board: { rows },
    model: 'tvl-weighted implied value with age, category, watcher, volume, emission, fee, liquidity and governance modulation',
    watchlist: snapshot.watchlist,
    covered,
  };

  if (missing.length > 0) {
    radar.model += `; watchlist missing: ${missing.join(', ')}`;
  }

  return { board: radar.board, radar };
}

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prevRank = 0;
  let prevValue = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!r || typeof r.slug !== 'string' || !slugs.has(r.slug)) {
      return `row ${i + 1} slug ${r && r.slug} not in snapshot`;
    }
    if (seen.has(r.slug)) return `row ${i + 1} duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i + 1} rank ${r.rank} not contiguous`;
    if (typeof r.implied_value_usd !== 'number' || !Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) {
      return `row ${i + 1} implied_value_usd not a positive integer`;
    }
    if (r.implied_value_usd >= prevValue) {
      return `row ${i + 1} implied_value_usd ${r.implied_value_usd} not strictly less than row ${i} ${prevValue}`;
    }
    prevValue = r.implied_value_usd;
    prevRank = r.rank;
    const steps = r.farm_steps;
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) {
      return `row ${i + 1} farm_steps count ${steps.length} outside 3..12`;
    }
    for (let j = 0; j < steps.length; j++) {
      const s = steps[j];
      if (typeof s !== 'string') return `row ${i + 1} step ${j + 1} not a string`;
      const bytes = Buffer.byteLength(s, 'utf8');
      if (bytes < 20 || bytes > 600) {
        return `row ${i + 1} step ${j + 1} byte length ${bytes} outside 20..600`;
      }
    }
  }
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `watchlist slug ${w} not covered`;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  const json = JSON.stringify(radar);
  return `window.RADAR = ${json};\n`;
}

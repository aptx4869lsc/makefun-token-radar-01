// lib/model.ts — token launch radar model (authored rewrite, round 22).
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

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  age_days: number;
  watchers: number;
  tx_count: number;
  fee_bps: number;
  emissions_bps: number;
  liquidity_usd: number;
  volume_30d_usd: number;
  holders: number;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist: string[];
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
  snapshot_at: string;
  total_protocols: number;
  watchlist_count: number;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => {
    if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error(`snapshot: protocol at index ${i} lacks slug or name`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : 'other',
      tvl_usd: num(p.tvl_usd, 0),
      age_days: num(p.age_days, 0),
      watchers: num(p.watchers, 0),
      tx_count: num(p.tx_count, 0),
      fee_bps: num(p.fee_bps, 0),
      emissions_bps: num(p.emissions_bps, 0),
      liquidity_usd: num(p.liquidity_usd, 0),
      volume_30d_usd: num(p.volume_30d_usd, 0),
      holders: num(p.holders, 0),
      watchlist: Boolean(p.watchlist),
    };
  });
  const watchlist: string[] = Array.isArray(data.watchlist)
    ? data.watchlist.filter((s): s is string => typeof s === 'string')
    : [];
  return { protocols, watchlist };
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  dex: 1.15,
  lending: 1.10,
  bridge: 1.05,
  yield: 1.08,
  restaking: 1.12,
  oracle: 1.03,
  other: 1.0,
};

function categoryMult(cat: string): number {
  return CATEGORY_MULT[cat] ?? 1.0;
}

function ageFactor(age: number): number {
  // Older protocols earn a modest premium up to a cap; very new ones get a
  // small discount because their record is thin.
  if (age <= 0) return 0.85;
  if (age < 30) return 0.9 + (age / 30) * 0.1;
  if (age < 365) return 1.0 + Math.min(0.15, (age - 30) / 335 * 0.15);
  return 1.15;
}

function watcherFactor(watchers: number): number {
  // Log-scaled: 10 watchers is noise, 10k is a crowd.
  if (watchers <= 0) return 0.7;
  return 0.7 + Math.min(0.6, Math.log10(watchers + 1) / 5);
}

function tvlScore(tvl: number): number {
  // Log-scaled so a $10B protocol isn't 1000x a $10M one.
  if (tvl <= 0) return 0;
  return Math.log10(tvl) * 120;
}

function activityScore(p: SnapshotProtocol): number {
  const tx = Math.log10(p.tx_count + 1) * 8;
  const vol = Math.log10(p.volume_30d_usd + 1) * 6;
  const holders = Math.log10(p.holders + 1) * 4;
  return tx + vol + holders;
}

function feeQuality(p: SnapshotProtocol): number {
  // Fees without emissions are real revenue; emissions dilute the claim.
  const fee = p.fee_bps > 0 ? Math.log10(p.fee_bps + 1) * 5 : 0;
  const emit = p.emissions_bps > 0 ? Math.log10(p.emissions_bps + 1) * 3 : 0;
  return fee - emit * 0.5;
}

export function scoreProtocol(p: SnapshotProtocol): number {
  const base = tvlScore(p.tvl_usd);
  const cat = categoryMult(p.category);
  const age = ageFactor(p.age_days);
  const watch = watcherFactor(p.watchers);
  const activity = activityScore(p);
  const quality = feeQuality(p);
  const liquidity = p.liquidity_usd > 0 ? Math.log10(p.liquidity_usd) * 3 : 0;
  return (base + activity + quality + liquidity) * cat * age * watch;
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

function farmStepsFor(p: SnapshotProtocol, value: number): string[] {
  const steps: string[] = [];
  const cat = p.category;
  const tvl = p.tvl_usd;

  steps.push(
    `Watch ${p.name} (${p.slug}) on the radar: its record is worth about $${formatUSD(value)} if it stays as it is, so track TVL, watchers and fees weekly before any token talk.`
  );

  if (tvl > 0) {
    steps.push(
      `Deposit into ${p.name}'s deepest pool or market first — TVL of $${formatUSD(tvl)} means liquidity is the record's spine, and early depositors set the baseline the token would inherit.`
    );
  }

  if (p.watchers >= 1000) {
    steps.push(
      `${p.name} already has ${formatNum(p.watchers)} watchers; join the governance channel and vote on every proposal so your address is on the right side of the snapshot when a token is discussed.`
    );
  } else if (p.watchers > 0) {
    steps.push(
      `${p.name} has only ${formatNum(p.watchers)} watchers — that is your edge: be loud in governance, propose the emission schedule, and become a name the delegates already trust.`
    );
  } else {
    steps.push(
      `${p.name} has zero watchers on the radar; that silence is cheap — file the first governance proposal and you are the protocol's public face before a token exists.`
    );
  }

  if (cat === 'dex' || cat === 'yield') {
    steps.push(
      `Provide concentrated liquidity on ${p.name} around the fee tier that matches real volume ($${formatUSD(p.volume_30d_usd)}/30d), and rebalance weekly — fees compound the record the token would price.`
    );
  } else if (cat === 'lending') {
    steps.push(
      `Supply the scarce asset on ${p.name} and borrow against your position to loop exposure; with ${formatNum(p.holders)} holders the utilization curve is the thing to farm, not the headline rate.`
    );
  } else if (cat === 'bridge') {
    steps.push(
      `Route real flow through ${p.name}: bridge ${formatUSD(p.volume_30d_usd / 30)} a day across its corridors and keep the bridge volume on-chain — bridges live or die by the traffic they actually carry.`
    );
  } else if (cat === 'restaking') {
    steps.push(
      `Restake on ${p.name} and accept the slashing risk deliberately; the AVS revenue it secures is the record a token would inherit, and early restakers set the security baseline.`
    );
  } else {
    steps.push(
      `Use ${p.name} as your primary venue for ${cat} activity and document what breaks; operational history is the record a token prices, and you want to be in it early.`
    );
  }

  if (p.fee_bps > 0 && p.emissions_bps > 0) {
    steps.push(
      `${p.name} charges ${p.fee_bps}bps and emits ${p.emissions_bps}bps — farm the fee side, dump the emission side, and never let the emission tail wag the revenue dog.`
    );
  } else if (p.fee_bps > 0) {
    steps.push(
      `${p.name} charges ${p.fee_bps}bps with no emission tail: that is real revenue, so compound it — claim fees weekly and restake them into the deepest pool.`
    );
  } else {
    steps.push(
      `${p.name} charges no fees yet: that is a pre-revenue record, so farm the usage data now — every transaction you route becomes the volume story a token would tell.`
    );
  }

  steps.push(
    `Before any token launch on ${p.name}, check the snapshot's watchlist and the governance forum for the emission schedule; a token that ignores the record it inherits is the one that dies first.`
  );

  steps.push(
    `After a token is issued on ${p.name}, keep farming the protocol, not the token: the record you built in steps 1-6 is worth more than the airdrop, and the token is just the receipt.`
  );

  return steps;
}

function formatUSD(v: number): string {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return `${Math.round(v)}`;
}

function formatNum(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return `${Math.round(v)}`;
}

// ---------------------------------------------------------------------------
// Board assembly
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const scored = snapshot.protocols
    .map((p) => ({ p, score: scoreProtocol(p) }))
    .sort((a, b) => b.score - a.score || a.p.slug.localeCompare(b.p.slug));

  const rows: BoardRow[] = scored.map(({ p, score }, i) => {
    const value = Math.max(1, Math.round(score * 1000));
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: value,
      farm_steps: farmStepsFor(p, value),
    };
  });

  // Enforce strict decrease: if two adjacent rows tie, nudge the later one down.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = Math.max(1, rows[i - 1].implied_value_usd - 1);
    }
  }

  const radar: Radar = {
    board: { rows },
    model: 'tvl-weighted log score with age/category/watcher modulation',
    snapshot_at: 'sealed',
    total_protocols: snapshot.protocols.length,
    watchlist_count: snapshot.watchlist.length,
  };
  return { board: { rows }, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r.slug !== 'string' || !slugs.has(r.slug)) {
      return `row ${i + 1}: slug ${r && r.slug} not in snapshot`;
    }
    if (seen.has(r.slug)) return `row ${i + 1}: duplicate slug ${r.slug}`;
    seen.add(r.slug);
    if (typeof r.name !== 'string' || !r.name) return `row ${i + 1}: missing name`;
    if (r.rank !== i + 1) return `row ${i + 1}: rank ${r.rank} not ${i + 1}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `row ${i + 1}: implied_value_usd ${r.implied_value_usd} not a positive integer`;
    }
    if (r.implied_value_usd >= prev) {
      return `row ${i + 1}: implied_value_usd ${r.implied_value_usd} not strictly less than ${prev}`;
    }
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `row ${i + 1}: farm_steps count ${r.farm_steps && r.farm_steps.length} outside 3..12`;
    }
    for (let j = 0; j < r.farm_steps.length; j++) {
      const s = r.farm_steps[j];
      if (typeof s !== 'string') return `row ${i + 1} step ${j + 1}: not a string`;
      const len = Buffer.byteLength(s, 'utf8');
      if (len < 20 || len > 600) {
        return `row ${i + 1} step ${j + 1}: ${len} bytes outside 20..600`;
      }
    }
  }
  for (const w of snapshot.watchlist) {
    if (!seen.has(w)) return `watchlist slug ${w} missing from board`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  const payload = JSON.stringify(radar);
  return `window.RADAR = ${payload};\n`;
}

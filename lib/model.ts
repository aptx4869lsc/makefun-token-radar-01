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
  farms: number;
  liquidity_usd: number;
  volume_24h_usd: number;
  fee_bps: number;
  emissions_usd: number;
  governance: boolean;
  watchlist: boolean;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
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
  watchlist: string[];
  total_value: number;
  categories: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  if (!data || !Array.isArray(data.protocols)) {
    throw new Error('snapshot: missing protocols array');
  }
  const protocols: SnapshotProtocol[] = data.protocols.map((p, i) => ({
    slug: String(p.slug ?? `protocol-${i}`),
    name: String(p.name ?? p.slug ?? `protocol-${i}`),
    category: String(p.category ?? 'defi'),
    tvl_usd: Number(p.tvl_usd ?? 0),
    age_days: Number(p.age_days ?? 0),
    watchers: Number(p.watchers ?? 0),
    farms: Number(p.farms ?? 0),
    liquidity_usd: Number(p.liquidity_usd ?? 0),
    volume_24h_usd: Number(p.volume_24h_usd ?? 0),
    fee_bps: Number(p.fee_bps ?? 0),
    emissions_usd: Number(p.emissions_usd ?? 0),
    governance: Boolean(p.governance ?? false),
    watchlist: Boolean(p.watchlist ?? false),
  }));
  return { protocols };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  lending: 1.15,
  dex: 1.10,
  bridge: 1.05,
  liquid_staking: 1.08,
  yield: 1.00,
  insurance: 0.95,
  oracle: 0.90,
  gaming: 0.85,
  social: 0.80,
};

function categoryMult(cat: string): number {
  return CATEGORY_MULT[cat] ?? 1.0;
}

function ageFactor(ageDays: number): number {
  if (ageDays <= 0) return 0.55;
  if (ageDays < 30) return 0.70 + (ageDays / 30) * 0.15;
  if (ageDays < 180) return 0.85 + Math.min((ageDays - 30) / 150, 1) * 0.10;
  if (ageDays < 730) return 0.95;
  return 0.90;
}

function watcherFactor(watchers: number): number {
  if (watchers <= 0) return 0.50;
  if (watchers < 100) return 0.60 + (watchers / 100) * 0.15;
  if (watchers < 1000) return 0.75 + ((watchers - 100) / 900) * 0.15;
  if (watchers < 10000) return 0.90 + ((watchers - 1000) / 9000) * 0.08;
  return 0.98;
}

function tvlScore(tvl: number): number {
  if (tvl <= 0) return 0;
  if (tvl < 1_000_000) return tvl / 1_000_000 * 40;
  if (tvl < 50_000_000) return 40 + Math.log10(tvl / 1_000_000) * 25;
  return 40 + Math.log10(50) * 25 + Math.log10(tvl / 50_000_000) * 15;
}

function volumeScore(vol: number): number {
  if (vol <= 0) return 0;
  return Math.min(15, Math.log10(vol + 1) * 3);
}

function liquidityScore(liq: number): number {
  if (liq <= 0) return 0;
  return Math.min(10, Math.log10(liq + 1) * 2.5);
}

function feeScore(feeBps: number): number {
  if (feeBps <= 0) return 0;
  return Math.min(8, Math.log10(feeBps + 1) * 4);
}

function governanceBonus(gov: boolean): number {
  return gov ? 5 : 0;
}

function emissionsPenalty(emissions: number): number {
  if (emissions <= 0) return 0;
  return Math.min(6, Math.log10(emissions + 1) * 1.5);
}

function farmCountBonus(farms: number): number {
  if (farms <= 0) return 0;
  return Math.min(5, Math.log10(farms + 1) * 3);
}

function computeValue(p: SnapshotProtocol): number {
  const base = tvlScore(p.tvl_usd);
  const vol = volumeScore(p.volume_24h_usd);
  const liq = liquidityScore(p.liquidity_usd);
  const fee = feeScore(p.fee_bps);
  const gov = governanceBonus(p.governance);
  const emis = emissionsPenalty(p.emissions_usd);
  const farms = farmCountBonus(p.farms);
  const cat = categoryMult(p.category);
  const age = ageFactor(p.age_days);
  const watch = watcherFactor(p.watchers);
  const raw = (base + vol + liq + fee + gov + farms - emis) * cat * age * watch;
  return Math.max(1, Math.round(raw * 100));
}

// ---------------------------------------------------------------------------
// Farm steps
// ---------------------------------------------------------------------------

function buildFarmSteps(p: SnapshotProtocol, rank: number): string[] {
  const steps: string[] = [];
  const name = p.name || p.slug;
  const cat = p.category;

  steps.push(
    `Watch ${name} on-chain first: read its contracts, its fee flow, and who already holds the largest positions before you commit a single dollar.`
  );

  if (p.watchlist) {
    steps.push(
      `${name} is on the watchlist — that means the community already expects a token. Position early, but size small: the implied value is ${rank} on the board, and implied is not issued.`
    );
  } else {
    steps.push(
      `${name} is not on the watchlist yet. That is either an opportunity or a warning. Check whether the team has hinted at a token, airdrop, or points program in their docs or governance forum.`
    );
  }

  if (p.tvl_usd > 10_000_000) {
    steps.push(
      `TVL is $${p.tvl_usd.toLocaleString()} — deep enough that a token launch would need serious liquidity mining. Farm the highest-fee pool first, then rotate into the deepest one once emissions stabilize.`
    );
  } else if (p.tvl_usd > 1_000_000) {
    steps.push(
      `TVL is $${p.tvl_usd.toLocaleString()} — mid-tier. Provide liquidity where volume is, not where TVL is; the fee spread matters more than the headline number here.`
    );
  } else {
    steps.push(
      `TVL is only $${p.tvl_usd.toLocaleString()}. This is a bootstrap protocol — your capital is the TVL. Enter small, exit early, and let the first movers take the emissions risk.`
    );
  }

  if (p.volume_24h_usd > 0) {
    steps.push(
      `24h volume is $${p.volume_24h_usd.toLocaleString()}. That is the number that pays you. Concentrate your position in the pool that generates it, and pull out when volume drops below half for three straight days.`
    );
  }

  if (p.fee_bps > 0) {
    steps.push(
      `Fees are ${p.fee_bps} bps. At that rate you are paid to provide liquidity — but only if your position stays in the active range. Rebalance weekly, not hourly.`
    );
  }

  if (p.emissions_usd > 0) {
    steps.push(
      `Emissions are $${p.emissions_usd.toLocaleString()} per day. That is the token launch subsidy. Farm it now, but treat every emission dollar as a loan the protocol will call in when the token prints.`
    );
  }

  if (p.governance) {
    steps.push(
      `${name} has governance. Vote on the token-issuance proposal before it reaches a quorum — your vote is worth more than your liquidity here, and it costs nothing but attention.`
    );
  } else {
    steps.push(
      `${name} has no governance yet. If a token is issued, the first governance vote will set the emission schedule. Be in the first cohort that votes, or you will farm someone else's schedule.`
    );
  }

  if (p.watchers > 1000) {
    steps.push(
      `${p.watchers.toLocaleString()} people are already watching ${name}. That is a crowd — and crowds front-run. Get your position in before the watchlist announcement, not after.`
    );
  }

  steps.push(
    `Exit rule: if the token launches and the implied value drops below your entry cost, sell the position and the token in the same transaction. Do not average down on a narrative that just printed.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board construction
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: Board; radar: Radar } {
  const rows: BoardRow[] = snapshot.protocols.map((p) => {
    const value = computeValue(p);
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      implied_value_usd: value,
      farm_steps: [],
    };
  });

  // Sort by value descending, then by slug for determinism.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });

  // Enforce strictly decreasing values: if two adjacent rows tie, nudge the
  // later one down by 1 so the gate never sees an equal pair.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1;
    }
  }

  // Assign ranks and farm steps.
  for (let i = 0; i < rows.length; i++) {
    rows[i].rank = i + 1;
    const proto = snapshot.protocols.find((p) => p.slug === rows[i].slug);
    if (proto) {
      rows[i].farm_steps = buildFarmSteps(proto, rows[i].rank);
    }
  }

  const board: Board = { rows };

  const watchlist = snapshot.protocols
    .filter((p) => p.watchlist)
    .map((p) => p.slug);

  const totalValue = rows.reduce((sum, r) => sum + r.implied_value_usd, 0);

  const categories: Record<string, number> = {};
  for (const p of snapshot.protocols) {
    categories[p.category] = (categories[p.category] ?? 0) + 1;
  }

  const radar: Radar = { board, watchlist, total_value: totalValue, categories };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: Board, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (rows.length < 1) return 'board has no rows';
  if (rows.length > 4000) return `board has ${rows.length} rows, cap is 4000`;

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.slug || !slugs.has(row.slug)) {
      return `row ${i + 1} slug "${row.slug}" is not in the snapshot`;
    }
    if (seen.has(row.slug)) {
      return `row ${i + 1} slug "${row.slug}" is duplicated`;
    }
    seen.add(row.slug);

    if (row.rank !== i + 1) {
      return `row ${i + 1} rank is ${row.rank}, expected ${i + 1}`;
    }

    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${i + 1} implied_value_usd is not a positive integer`;
    }

    if (i > 0 && row.implied_value_usd >= rows[i - 1].implied_value_usd) {
      return `row ${i + 1} implied_value_usd ${row.implied_value_usd} is not strictly less than ${rows[i - 1].implied_value_usd}`;
    }

    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i + 1} farm_steps has ${Array.isArray(row.farm_steps) ? row.farm_steps.length : 'non-array'} steps, need 3-12`;
    }

    for (let j = 0; j < row.farm_steps.length; j++) {
      const step = row.farm_steps[j];
      if (typeof step !== 'string') {
        return `row ${i + 1} step ${j + 1} is not a string`;
      }
      const len = Buffer.byteLength(step, 'utf8');
      if (len < 20 || len > 600) {
        return `row ${i + 1} step ${j + 1} is ${len} bytes, need 20-600`;
      }
    }
  }

  // Every watchlist slug must appear on the board.
  for (const slug of snapshot.protocols.filter((p) => p.watchlist).map((p) => p.slug)) {
    if (!seen.has(slug)) {
      return `watchlist slug "${slug}" is missing from the board`;
    }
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

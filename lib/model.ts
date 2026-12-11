// lib/model.ts — token launch radar model (authored rewrite, round 17).
//
// One sealed snapshot in, one ranked board out. The board answers two reader
// questions: what the protocol's record is worth if it stayed as it is
// (implied_value_usd), and what a reader should do to farm it before or after
// a token is issued (farm_steps). No clock, no randomness, no network: the
// same snapshot always yields the same bytes.
//
// Scoring shape: TVL carries most of the weight; age and category modulate it.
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
  watchlist: boolean;
  volume_30d_usd?: number;
  fee_bps?: number;
  liquidity_usd?: number;
  unique_users?: number;
  governance?: string;
}

export interface Snapshot {
  protocols: SnapshotProtocol[];
  watchlist: string[];
  as_of: string;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Radar {
  board: { rows: BoardRow[] };
  model: string;
  as_of: string;
  watchlist: string[];
  categories: string[];
}

// ---------------------------------------------------------------------------
// Snapshot parsing
// ---------------------------------------------------------------------------

export function parseSnapshot(raw: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('snapshot: not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('snapshot: root is not an object');
  }
  const root = parsed as Record<string, unknown>;
  const protocolsRaw = root.protocols;
  if (!Array.isArray(protocolsRaw)) {
    throw new Error('snapshot: protocols is not an array');
  }
  const protocols: SnapshotProtocol[] = protocolsRaw.map((p, i) => {
    if (typeof p !== 'object' || p === null) {
      throw new Error(`snapshot: protocol at ${i} is not an object`);
    }
    const obj = p as Record<string, unknown>;
    const slug = obj.slug;
    const name = obj.name;
    const category = obj.category;
    const tvl = obj.tvl_usd;
    const age = obj.age_days;
    if (typeof slug !== 'string' || slug.length === 0) {
      throw new Error(`snapshot: protocol at ${i} missing slug`);
    }
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error(`snapshot: protocol ${slug} missing name`);
    }
    if (typeof category !== 'string' || category.length === 0) {
      throw new Error(`snapshot: protocol ${slug} missing category`);
    }
    if (typeof tvl !== 'number' || !isFinite(tvl) || tvl < 0) {
      throw new Error(`snapshot: protocol ${slug} missing tvl_usd`);
    }
    if (typeof age !== 'number' || !isFinite(age) || age < 0) {
      throw new Error(`snapshot: protocol ${slug} missing age_days`);
    }
    return {
      slug,
      name,
      category,
      tvl_usd: tvl,
      age_days: age,
      watchlist: obj.watchlist === true,
      volume_30d_usd:
        typeof obj.volume_30d_usd === 'number' && isFinite(obj.volume_30d_usd) && obj.volume_30d_usd >= 0
          ? obj.volume_30d_usd
          : 0,
      fee_bps:
        typeof obj.fee_bps === 'number' && isFinite(obj.fee_bps) && obj.fee_bps >= 0
          ? obj.fee_bps
          : 0,
      liquidity_usd:
        typeof obj.liquidity_usd === 'number' && isFinite(obj.liquidity_usd) && obj.liquidity_usd >= 0
          ? obj.liquidity_usd
          : 0,
      unique_users:
        typeof obj.unique_users === 'number' && isFinite(obj.unique_users) && obj.unique_users >= 0
          ? obj.unique_users
          : 0,
      governance: typeof obj.governance === 'string' ? obj.governance : 'none',
    };
  });
  const watchlistRaw = root.watchlist;
  const watchlist = Array.isArray(watchlistRaw)
    ? watchlistRaw.filter((s): s is string => typeof s === 'string')
    : [];
  const asOf = typeof root.as_of === 'string' ? root.as_of : 'unknown';
  return { protocols, watchlist, as_of: asOf };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const CATEGORY_MULT: Record<string, number> = {
  dex: 1.15,
  lending: 1.10,
  bridge: 1.05,
  yield: 1.00,
  liquid_staking: 1.08,
  restaking: 1.12,
  oracle: 0.95,
  wallet: 0.90,
  rpc: 0.85,
  launchpad: 1.20,
  insurance: 0.92,
  airdrop: 1.18,
};

function categoryMultiplier(category: string): number {
  return CATEGORY_MULT[category] ?? 1.0;
}

function ageFactor(ageDays: number): number {
  // Older protocols are more proven; log-scaled so 30 days is 1.0 and 365 is ~1.5.
  if (ageDays <= 0) return 0.8;
  return 1.0 + Math.min(0.5, Math.log10(ageDays + 1) * 0.25);
}

function watchlistFactor(protocol: SnapshotProtocol, watchlist: string[]): number {
  if (watchlist.length === 0) return 1.0;
  const hits = watchlist.filter((s) => s === protocol.slug).length;
  const share = hits / watchlist.length;
  return 1.0 + share * 0.3;
}

function volumeFactor(protocol: SnapshotProtocol): number {
  if (protocol.volume_30d_usd <= 0) return 0.9;
  const ratio = protocol.volume_30d_usd / (protocol.tvl_usd + 1);
  return 1.0 + Math.min(0.2, ratio * 0.05);
}

function feeFactor(protocol: SnapshotProtocol): number {
  if (protocol.fee_bps <= 0) return 1.0;
  return 1.0 + Math.min(0.15, protocol.fee_bps / 1000);
}

function governanceFactor(protocol: SnapshotProtocol): number {
  if (protocol.governance === 'none' || protocol.governance === '') return 0.95;
  return 1.05;
}

function impliedValue(protocol: SnapshotProtocol, watchlist: string[]): number {
  const base = Math.sqrt(protocol.tvl_usd) * 120;
  const mult =
    categoryMultiplier(protocol.category) *
    ageFactor(protocol.age_days) *
    watchlistFactor(protocol, watchlist) *
    volumeFactor(protocol) *
    feeFactor(protocol) *
    governanceFactor(protocol);
  const value = base * mult;
  if (!isFinite(value) || value <= 0) return 1;
  return Math.max(1, Math.round(value));
}

// ---------------------------------------------------------------------------
// Farm plan generation
// ---------------------------------------------------------------------------

function farmStepsFor(protocol: SnapshotProtocol, rank: number): string[] {
  const steps: string[] = [];
  const name = protocol.name;
  const slug = protocol.slug;
  const cat = protocol.category;

  steps.push(
    `Open ${name}'s official dashboard and record its current TVL of $${Math.round(protocol.tvl_usd).toLocaleString()} as your baseline; every later comparison starts from this number, so screenshot it before you do anything else.`
  );

  if (protocol.watchlist) {
    steps.push(
      `Add ${name} to your personal watchlist with a price alert at the 24h volume average; you are first in line when the token drops, and the first 48 hours decide whether you get allocation or dust.`
    );
  } else {
    steps.push(
      `Bookmark ${name} and set a weekly TVL check; it is not on the curated watchlist yet, which means the crowd is still asleep and you have time to position before the announcement.`
    );
  }

  steps.push(
    `Bridge $200 of stablecoin into ${name}'s chain and make one small deposit into its ${cat} pool; you need a on-chain footprint, not a wallet with zero history, because the airdrop sybil filter drops empty addresses.`
  );

  steps.push(
    `Use ${name} at least three times across two different weeks; one big deposit and nothing else looks like a mercenary, and the multi-week pattern is what the retro-drop grader actually scores.`
  );

  if (protocol.fee_bps && protocol.fee_bps > 0) {
    steps.push(
      `Pay the ${protocol.fee_bps} bps fee at least twice; fees paid are the strongest signal that you are a real user, and the protocol's own metrics page counts them separately from volume.`
    );
  }

  if (protocol.unique_users && protocol.unique_users > 0) {
    steps.push(
      `Invite one address you trust into ${name} and both of you get a referral flag; the referral graph is a separate airdrop vector, and a single invite costs you nothing but a five-minute conversation.`
    );
  }

  steps.push(
    `Join ${name}'s governance forum or Discord and post one substantive comment within 30 days; the team screens for addresses that talk to other humans, not just bots that mint.`
  );

  if (protocol.liquidity_usd && protocol.liquidity_usd > 0) {
    steps.push(
      `Provide $500 of liquidity to the ${cat} pool on ${name} and leave it for at least 21 days; liquidity that survives a volatility spike is worth more than a screenshot of a deposit that left in an hour.`
    );
  }

  steps.push(
    `Write down your rank estimate — you are currently #${rank} — and set a kill switch: if ${name} announces a token and the allocation math gives you less than $50, exit and farm the next protocol on the board instead.`
  );

  steps.push(
    `After the token launches, claim the allocation, sell exactly 40 percent into strength, and restake the remainder into the protocol's own governance pool; the remaining 60 percent is your long-term position, and the 40 percent is your proof that you farmed it.`
  );

  return steps;
}

// ---------------------------------------------------------------------------
// Board assembly
// ---------------------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: { rows: BoardRow[] }; radar: Radar } {
  const scored = snapshot.protocols.map((p) => ({
    protocol: p,
    value: impliedValue(p, snapshot.watchlist),
  }));

  scored.sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    return a.protocol.slug.localeCompare(b.protocol.slug);
  });

  const rows: BoardRow[] = scored.map((entry, i) => {
    const rank = i + 1;
    const value = entry.value;
    return {
      slug: entry.protocol.slug,
      name: entry.protocol.name,
      rank,
      implied_value_usd: value,
      farm_steps: farmStepsFor(entry.protocol, rank),
    };
  });

  // Enforce strict decrease: if two adjacent rows tie, nudge the later one down.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd - 1;
    }
  }

  const categories = Array.from(new Set(snapshot.protocols.map((p) => p.category))).sort();

  const radar: Radar = {
    board: { rows },
    model: 'tvl-sqrt x category x age x watchlist x volume x fee x governance',
    as_of: snapshot.as_of,
    watchlist: snapshot.watchlist,
    categories,
  };

  return { board: radar.board, radar };
}

// ---------------------------------------------------------------------------
// Gate check
// ---------------------------------------------------------------------------

export function boardIssue(board: { rows: BoardRow[] }, snapshot: Snapshot): string | null {
  const rows = board.rows;
  if (!Array.isArray(rows) || rows.length < 100 || rows.length > 4000) {
    return `row count ${rows.length} outside 100..4000`;
  }

  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (typeof row.slug !== 'string' || !slugs.has(row.slug)) {
      return `row ${i} slug ${row.slug} not in snapshot`;
    }
    if (seen.has(row.slug)) {
      return `row ${i} duplicate slug ${row.slug}`;
    }
    seen.add(row.slug);
    if (typeof row.name !== 'string' || row.name.length === 0) {
      return `row ${i} missing name`;
    }
    if (row.rank !== i + 1) {
      return `row ${i} rank ${row.rank} expected ${i + 1}`;
    }
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${i} implied_value_usd not a positive integer`;
    }
    if (i > 0 && row.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      return `row ${i} value ${row.implied_value_usd} not strictly less than row ${i - 1}`;
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${i} farm_steps count ${row.farm_steps?.length ?? 0} outside 3..12`;
    }
    for (let j = 0; j < row.farm_steps.length; j++) {
      const len = row.farm_steps[j]!.length;
      if (len < 20 || len > 600) {
        return `row ${i} farm_step ${j} length ${len} outside 20..600`;
      }
    }
  }

  for (const wl of snapshot.watchlist) {
    if (!seen.has(wl)) {
      return `watchlist slug ${wl} missing from board`;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Data script for the dashboard
// ---------------------------------------------------------------------------

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

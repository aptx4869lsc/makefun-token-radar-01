// The value model and the board gate for token-radar-01. Everything here is a pure function of the
// sealed snapshot: same bytes in, same bytes out, no clock, no randomness.
//
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
// The cap is what stops a small TVL protocol with a hot category from printing a fantasy number.
import { readFileSync } from 'node:fs';

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.6,
  Perp: 1.55,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  Yield: 1.1,
  Index: 1.05,
};

const DEFAULT_MULTIPLE = 1.15;
const FRESH_WINDOW_DAYS = 90;
const FRESHNESS_BONUS = 1.15;
const CAP_MULTIPLE = 3;

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
}

export interface Snapshot {
  as_of: string;
  protocols: SnapshotProtocol[];
  watchlist: unknown[];
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  rank: number;
  implied_value_usd: number;
  tvl_usd: number;
  momentum: number;
  fee_30d_usd: number | null;
  emissions: number | null;
  farm_steps: string[];
}

export interface Radar {
  rows: BoardRow[];
  model: {
    formula: string;
    category_multiple: Record<string, number>;
    cap_multiple: number;
    as_of: string;
  };
}

function daysBetween(asOf: string, listedAt: string): number {
  const a = Date.parse(asOf);
  const b = Date.parse(listedAt);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return FRESH_WINDOW_DAYS + 1;
  return Math.max(0, (a - b) / 86_400_000);
}

function slugOf(w: unknown): string {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    const o = w as Record<string, unknown>;
    if (typeof o.slug === 'string') return o.slug;
    if (typeof o.name === 'string') return o.name;
  }
  return '';
}

function farmStepsFor(protocol: SnapshotProtocol, implied: number, tvl: number): string[] {
  const cat = protocol.category;
  const base = `Track ${protocol.name} on-chain daily: TVL, unique addresses, and the fee switch.`;
  const evidence = `Collect evidence: weekly proof of reserves, the fee schedule, and the multisig signers.`;
  const exit = `Exit if TVL falls 20% week over week or the fee switch is turned off.`;
  const book = `Book the position in the watchlist ledger with the entry TVL and the date.`;
  const pre = protocol.mcap_usd === null
    ? `No token yet: farm the points program now, before the airdrop snapshot, with weekly on-chain activity.`
    : `Token live: size to 1% of TVL and hedge the emissions with a perp short.`;
  const size = implied > 0 ? `Size the farm to ${Math.round(implied / Math.max(tvl, 1) * 100)}% of the implied value.` : `Size the farm to zero until the model clears.`;
  return [base, evidence, pre, size, exit, book];
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z',
    protocols,
    watchlist,
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const asOf = snapshot.as_of;
  const rows: BoardRow[] = [];

  for (const protocol of snapshot.protocols) {
    if (protocol.mcap_usd !== null) continue;
    const tvl = protocol.tvl_usd ?? 0;
    const multiple = CATEGORY_MULTIPLE[protocol.category] ?? DEFAULT_MULTIPLE;
    const momentum = 1 + 0.9 * (protocol.change_7d ?? 0);
    const age = daysBetween(asOf, protocol.listed_at ?? asOf);
    const freshness = age <= FRESH_WINDOW_DAYS ? FRESHNESS_BONUS : 1;
    const spread = 1 + Math.min(protocol.chains.length, 6) * 0.03;
    let implied = tvl * multiple * momentum * freshness * spread;
    implied = Math.min(implied, tvl * CAP_MULTIPLE);
    implied = Math.round(implied);

    rows.push({
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      rank: 0,
      implied_value_usd: implied,
      tvl_usd: tvl,
      momentum: Math.round((protocol.change_7d ?? 0) * 100),
      fee_30d_usd: null,
      emissions: null,
      farm_steps: farmStepsFor(protocol, implied, tvl),
    });
  }

  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let rank = 0;
  let last = -1;
  for (const row of rows) {
    if (row.implied_value_usd !== last) rank += 1;
    row.rank = rank;
    last = row.implied_value_usd;
  }

  return {
    board: rows,
    radar: {
      rows,
      model: {
        formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
        category_multiple: CATEGORY_MULTIPLE,
        cap_multiple: CAP_MULTIPLE,
        as_of: asOf,
      },
    },
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1 || board.length > 4000) return `row count ${board.length} outside 1..4000`;
  const watch = snapshot.watchlist.map(slugOf).filter(Boolean);
  const seen = new Set(board.map((r) => r.slug));
  for (const slug of watch) if (!seen.has(slug)) return `watchlist slug ${slug} missing from the board`;
  let lastRank = 0;
  let lastValue = Number.POSITIVE_INFINITY;
  for (const row of board) {
    if (!Number.isFinite(row.implied_value_usd)) return `row ${row.slug} has a non-finite implied value`;
    if (row.implied_value_usd > lastValue) return `row ${row.slug} breaks the descending order`;
    if (row.rank !== lastRank && row.rank !== lastRank + 1) return `row ${row.slug} rank jumps`;
    if (row.implied_value_usd === lastValue && row.rank !== lastRank) return `row ${row.slug} ties without a rank step`;
    lastRank = row.rank;
    lastValue = row.implied_value_usd;
  }
  return null;
}

export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

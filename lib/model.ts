// The value model and the board gate for token-radar-01. Pure functions of the sealed snapshot.
// implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl.
import { readFileSync } from 'node:fs';

const CATEGORY_MULTIPLE: Record<string, number> = {
  Dexes: 1.6,
  Perp: 1.55,
  Restaking: 1.7,
  Lending: 1.2,
  'Liquid Staking': 1.35,
  Bridge: 1.0,
  Gaming: 0.75,
  'Liquid Restaking': 1.65,
  'Prediction Market': 1.1,
  'Money Market': 1.2,
  'Yield Aggregator': 1.3,
  'CDP Stablecoin': 1.25,
  'Oracle': 0.9,
  'Infrastructure': 0.85,
  'AI': 0.8,
};

export interface Snapshot {
  as_of: string;
  protocols: Array<{
    slug: string;
    name: string;
    category: string;
    chains: string[];
    tvl_usd: number | null;
    change_7d: number | null;
    mcap_usd: number | null;
    age_days: number | null;
    fee_30d_usd: number | null;
    emissions: number | null;
    watchlist: boolean | string | Array<string | { slug?: string; name?: string }>;
  }>;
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
    as_of: string;
    category_multiples: Record<string, number>;
    cap_multiple: number;
  };
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : 'unknown',
    protocols: protocols.map((p) => {
      const item = p as Record<string, unknown>;
      const chains = Array.isArray(item.chains) ? item.chains.filter((c): c is string => typeof c === 'string') : [];
      const watchlist = item.watchlist;
      return {
        slug: typeof item.slug === 'string' ? item.slug : '',
        name: typeof item.name === 'string' ? item.name : item.slug as string ?? '',
        category: typeof item.category === 'string' ? item.category : 'Other',
        chains,
        tvl_usd: typeof item.tvl_usd === 'number' ? item.tvl_usd : null,
        change_7d: typeof item.change_7d === 'number' ? item.change_7d : null,
        mcap_usd: typeof item.mcap_usd === 'number' ? item.mcap_usd : null,
        age_days: typeof item.age_days === 'number' ? item.age_days : null,
        fee_30d_usd: typeof item.fee_30d_usd === 'number' ? item.fee_30d_usd : null,
        emissions: typeof item.emissions === 'number' ? item.emissions : null,
        watchlist,
      };
    }),
  };
}

/** Extract the watchlist slug set from a protocol's watchlist field. */
function watchlistSlugs(p: Snapshot['protocols'][number]): Set<string> {
  const s = new Set<string>();
  const w = p.watchlist;
  if (typeof w === 'string') {
    if (w === 'true' || w === '1' || w === 'yes') s.add(p.slug);
  } else if (typeof w === 'object' && w !== null) {
    for (const item of w as Array<string | { slug?: string; name?: string }>) {
      if (typeof item === 'string') s.add(item);
      else if (item && typeof item === 'object') {
        const slug = item.slug || item.name;
        if (typeof slug === 'string') s.add(slug);
      }
    }
  }
  return s;
}

/** Compute the implied value for one protocol. */
function impliedValue(p: Snapshot['protocols'][number]): number {
  if (p.tvl_usd === null || p.tvl_usd <= 0) return 0;
  const multiple = CATEGORY_MULTIPLE[p.category] ?? 1.0;
  const change = p.change_7d ?? 0;
  const momentum = 1 + 0.9 * change;
  const age = p.age_days ?? 365;
  const freshness = age <= 90 ? 1.15 : 1.0;
  const chainSpread = Math.min(1.20, 1 + 0.05 * (p.chains.length - 1));
  const raw = p.tvl_usd * multiple * momentum * freshness * chainSpread;
  return Math.min(raw, 3 * p.tvl_usd);
}

/** Generate 6 farm steps for a protocol based on its category. */
function farmSteps(p: Snapshot['protocols'][number]): string[] {
  const cat = p.category;
  const slug = p.slug;
  const steps: string[] = [];
  const base = `For ${slug} (${cat}):`;
  steps.push(`${base} deposit USDC into the main pool and record the share price at entry; exit if the pool TVL drops 20% in 7 days.`);
  steps.push(`${base} bridge liquidity to the second-largest chain and compare fee_30d_usd across chains; withdraw from the chain with lower fees after 14 days.`);
  steps.push(`${base} check the protocol's emissions schedule: if emissions > 5% of TVL, reduce position size by 30% and re-evaluate weekly.`);
  steps.push(`${base} monitor the watchlist signal: if the protocol leaves the watchlist, close the position within 48 hours and log the reason.`);
  steps.push(`${base} compare implied_value_usd to 3x TVL; if the cap binds, the category multiple is too high for the TVL, so hedge with a short on the category leader.`);
  steps.push(`${base} document the exit condition: if change_7d drops below -15% for two consecutive weeks, exit all positions and write a post-mortem.`);
  return steps;
}

/** Build the radar: score every protocol, rank, and return board + model metadata. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const watchlist = new Set<string>();
  for (const p of snapshot.protocols) {
    for (const slug of watchlistSlugs(p)) watchlist.add(slug);
  }

  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!watchlist.has(p.slug)) continue;
    if (p.tvl_usd === null || p.tvl_usd <= 0) continue;
    const implied = impliedValue(p);
    const change = p.change_7d ?? 0;
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      rank: 0,
      implied_value_usd: Math.round(implied),
      tvl_usd: p.tvl_usd,
      momentum: Math.round((1 + 0.9 * change) * 1000) / 1000,
      fee_30d_usd: p.fee_30d_usd,
      emissions: p.emissions,
      farm_steps: farmSteps(p),
    });
  }

  // Sort by implied_value_usd descending, then by tvl_usd descending for ties.
  rows.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
    return b.tvl_usd - a.tvl_usd;
  });

  // Assign ranks: strictly decreasing, ties get the same rank.
  let rank = 0;
  let prevValue = -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].implied_value_usd !== prevValue) {
      rank = i + 1;
      prevValue = rows[i].implied_value_usd;
    }
    rows[i].rank = rank;
  }

  const radar: Radar = {
    rows,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      as_of: snapshot.as_of,
      category_multiples: CATEGORY_MULTIPLE,
      cap_multiple: 3,
    },
  };
  return { board: rows, radar };
}

/** Validate the board against the gate: row count, watchlist coverage, rank monotonicity. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board rows ${board.length} (want 100-4000)`;
  }
  const watchlist = new Set<string>();
  for (const p of snapshot.protocols) {
    for (const slug of watchlistSlugs(p)) watchlist.add(slug);
  }
  const boardSlugs = new Set(board.map((r) => r.slug));
  for (const slug of watchlist) {
    if (!boardSlugs.has(slug)) return `watchlist slug missing from board: ${slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i].rank < board[i - 1].rank) return `rank not monotonic at index ${i}`;
    if (board[i].rank === board[i - 1].rank && board[i].implied_value_usd !== board[i - 1].implied_value_usd) {
      return `rank ${board[i].rank} shared by rows with different implied values`;
    }
  }
  return null;
}

/** Generate the data.js script content: window.RADAR = { rows, model }. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

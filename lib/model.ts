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
  Index: 1.25,
  Money Market: 1.2,
  'Cross Chain': 1.0,
  Launchpad: 1.15,
  Oracle: 1.3,
  Insurance: 0.9,
};

const FRESHNESS_DAYS = 90;
const FRESHNESS_BONUS = 1.15;
const MOMENTUM_SCALE = 0.9;
const CAP_MULTIPLE = 3;

export interface Snapshot {
  as_of: string;
  protocols: Array<Record<string, unknown>>;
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
  emissions: string;
  farm_steps: string[];
}

export interface Radar {
  rows: BoardRow[];
  model: Record<string, unknown>;
}

/** Parse the sealed snapshot into a shape the model can trust. */
export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = Array.isArray(data.protocols) ? (data.protocols as Array<Record<string, unknown>>) : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  const as_of = typeof data.as_of === 'string' ? data.as_of : '';
  return { as_of, protocols, watchlist };
}

/** A watchlist entry may be a string slug or an object with slug/name. */
function watchlistSlug(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const obj = entry as Record<string, unknown>;
    if (typeof obj.slug === 'string') return obj.slug;
    if (typeof obj.name === 'string') return obj.name;
  }
  return '';
}

/** Days between snapshot date and the protocol's listed date. */
function ageDays(asOf: string, listed: string | null): number {
  if (!listed) return Number.POSITIVE_INFINITY;
  const a = Date.parse(asOf);
  const b = Date.parse(listed);
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (a - b) / 86_400_000);
}

/** The category multiple, with a sane default for unknown categories. */
function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

/** Chain spread: a small bonus for multi-chain deployments. */
function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.05;
  if (n === 3) return 1.1;
  return 1.15;
}

/** Momentum from the 7-day change: 1 + 0.9 * change_7d, floored at 0.1. */
function momentum(change7d: number | null): number {
  if (change7d === null || Number.isNaN(change7d)) return 1.0;
  return Math.max(0.1, 1 + MOMENTUM_SCALE * change7d);
}

/** Freshness: protocols listed inside the last 90 days get a 1.15x bonus. */
function freshness(asOf: string, listed: string | null): number {
  return ageDays(asOf, listed) <= FRESHNESS_DAYS ? FRESHNESS_BONUS : 1.0;
}

/** The implied value, capped at 3 x TVL. */
function impliedValue(tvl: number, category: string, change7d: number | null, asOf: string, chains: string[]): number {
  if (!(tvl > 0)) return 0;
  const raw = tvl * categoryMultiple(category) * momentum(change7d) * freshness(asOf, null) * chainSpread(chains);
  return Math.min(raw, tvl * CAP_MULTIPLE);
}

/** Farm steps per category: concrete actions, evidence to collect, exit conditions, accounting. */
function farmSteps(category: string, slug: string): string[] {
  const base = `Track ${slug} on-chain: record daily TVL, unique depositors, and fee revenue in a spreadsheet.`;
  const evidence = `Collect evidence: transaction hashes, governance proposals, and any official token-announcement channel posts.`;
  const exit = `Exit condition: stop farming if TVL drops 20% week over week or the team signals a token sale.`;
  const accounting = `Accounting: log every reward claim, gas spent, and unrealized P&L weekly.`;
  switch (category) {
    case 'Dexes':
      return [
        `Provide liquidity on ${slug} across the top three fee tiers and rebalance weekly.`,
        base, evidence,
        `Watch for a veToken or fee-switch governance proposal; vote if you hold the gauge weight.`,
        exit, accounting,
      ];
    case 'Perp':
      return [
        `Open small positions on ${slug} to earn maker rebates on low-volatility markets.`,
        base, evidence,
        `Check the funding-rate history; collect when annualized funding is positive.`,
        exit, accounting,
      ];
    case 'Restaking':
      return [
        `Restake ETH on ${slug} and enable AVS rewards once slashing conditions are published.`,
        base, evidence,
        `Monitor the EigenLayer activation queue and AVS fee distribution weekly.`,
        exit, accounting,
      ];
    case 'Lending':
      return [
        `Deposit stablecoins into ${slug}'s most-used lending market and borrow against blue-chip collateral.`,
        base, evidence,
        `Harvest protocol-owned liquidity incentives and claim any points airdrop.`,
        exit, accounting,
      ];
    case 'Liquid Staking':
      return [
        `Stake ETH via ${slug} and compound the LST rewards weekly.`,
        base, evidence,
        `Watch for a wrapped-LST integration that adds a second yield layer.`,
        exit, accounting,
      ];
    case 'Bridge':
      return [
        `Bridge stablecoins across ${slug} and capture the liquidity-mining rewards.`,
        base, evidence,
        `Track bridge volume and any sequencer-fee rebate program.`,
        exit, accounting,
      ];
    case 'Gaming':
      return [
        `Play ${slug}'s testnet quests and complete daily achievements for XP.`,
        base, evidence,
        `Watch for a season-end token distribution snapshot.`,
        exit, accounting,
      ];
    default:
      return [base, evidence, exit, accounting];
  }
}

/** Build the radar: score every watchlisted pre-token protocol and rank it. */
export function buildRadar(snapshot: Snapshot): Radar {
  const rows: BoardRow[] = [];
  for (const entry of snapshot.watchlist) {
    const slug = watchlistSlug(entry);
    if (!slug) continue;
    const proto = snapshot.protocols.find((p) => (p.slug as string) === slug || (p.name as string) === slug);
    if (!proto) continue;
    const tvl = typeof proto.tvl_usd === 'number' ? proto.tvl_usd : 0;
    const category = typeof proto.category === 'string' ? proto.category : 'Other';
    const chains = Array.isArray(proto.chains) ? (proto.chains as string[]) : [];
    const change7d = typeof proto.change_7d === 'number' ? proto.change_7d : null;
    const listed = typeof proto.listed === 'string' ? proto.listed : null;
    const value = impliedValue(tvl, category, change7d, snapshot.as_of, chains);
    rows.push({
      slug,
      name: typeof proto.name === 'string' ? proto.name : slug,
      category,
      chains,
      rank: 0,
      implied_value_usd: Math.round(value),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(momentum(change7d) * 1000) / 1000,
      fee_30d_usd: typeof proto.fee_30d_usd === 'number' ? proto.fee_30d_usd : null,
      emissions: typeof proto.emissions === 'string' ? proto.emissions : 'none',
      farm_steps: farmSteps(category, slug),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1;
  let prevRank = 0;
  rows.forEach((row, i) => {
    const rank = row.implied_value_usd === prev ? prevRank : i + 1;
    row.rank = rank;
    prev = row.implied_value_usd;
    prevRank = rank;
  });
  return {
    rows,
    model: {
      formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl',
      category_multiple: CATEGORY_MULTIPLE,
      momentum_scale: MOMENTUM_SCALE,
      freshness_days: FRESHNESS_DAYS,
      freshness_bonus: FRESHNESS_BONUS,
      cap_multiple: CAP_MULTIPLE,
      as_of: snapshot.as_of,
    },
  };
}

/** The gate: refuse a board that breaks the contract. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 1) return 'empty board';
  if (board.length > 4000) return 'board too large';
  const slugs = new Set(snapshot.protocols.map((p) => (p.slug as string) ?? ''));
  for (const row of board) {
    if (!row.slug || !slugs.has(row.slug)) return `unknown slug: ${row.slug}`;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 1) return `no farm steps: ${row.slug}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.rank >= board[i - 1]!.rank) return 'rank not strictly decreasing';
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return 'value not sorted';
  }
  return null;
}

/** The dashboard data script: window.RADAR = { rows, model }. */
export function dataScript(radar: Radar): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model })};\n`;
}

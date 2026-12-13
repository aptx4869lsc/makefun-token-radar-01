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
  'Yield Aggregator': 1.1,
  'Money Market': 1.15,
  'Derivatives': 1.5,
};

function categoryMultiple(category: string): number {
  return CATEGORY_MULTIPLE[category] ?? 1.0;
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return 0;
}

function nullNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  fee_30d_usd: number | null;
  emissions: number | null;
  listed_at: string | null;
}

export interface Snapshot {
  as_of: string;
  protocols: Protocol[];
  watchlist: unknown[];
}

export function parseSnapshot(raw: string): Snapshot {
  const data = JSON.parse(raw) as Partial<Snapshot>;
  const protocols = Array.isArray(data.protocols) ? data.protocols : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  return {
    as_of: typeof data.as_of === 'string' ? data.as_of : '1970-01-01',
    protocols,
    watchlist,
  };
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

function freshness(asOf: string, listedAt: string | null): number {
  if (!listedAt) return 1.0;
  const a = Date.parse(asOf);
  const l = Date.parse(listedAt);
  if (!Number.isFinite(a) || !Number.isFinite(l)) return 1.0;
  const days = Math.max(0, (a - l) / 86_400_000);
  if (days <= 90) return 1.15;
  if (days <= 365) return 1.05;
  return 1.0;
}

function chainSpread(chains: string[]): number {
  const n = chains.length;
  if (n <= 1) return 1.0;
  if (n === 2) return 1.03;
  if (n === 3) return 1.06;
  return 1.1;
}

function momentum(change: number | null): number {
  if (change === null) return 1.0;
  return 1 + 0.9 * change;
}

function farmStepsFor(p: Protocol): string[] {
  const cat = p.category || 'Other';
  const base = [
    `Open ${p.name}'s official docs and record the exact TVL methodology (chain, timestamp, source) in a spreadsheet; without a methodology the number is decoration.`,
    `Deposit a small test position on the base chain and screenshot the receipt plus the contract address; keep the tx hash as evidence the position is real.`,
    `Track the 7-day change in TVL and fees; if both fall for two consecutive weeks, write down why before adding more capital.`,
    `Read the governance forum for the token question and note the latest temperature check; a protocol that has not discussed a token is not a launch candidate.`,
    `Set an exit: if implied value drops below 1.5x TVL or the team misses a stated milestone, close the position and log the loss.`,
    `Book the result: entry price, exit price, fees paid, and one sentence on what the position taught you about the category.`,
  ];
  if (cat === 'Dexes') {
    return [base[0]!, base[1]!, 'Run a small arbitrage or liquidity provision test on the pool with the deepest volume; measure real fee capture per day.', 'Compare the fee share to the nearest competitor on the same chain; if the share is under 20 percent, the moat is a story, not a number.', base[4]!, base[5]!];
  }
  if (cat === 'Perp') {
    return [base[0]!, base[1]!, 'Trade one small round trip and record funding rate, fee, and slippage; the funding rate is the real cost of the position.', 'Check the insurance fund size and the liquidation engine on testnet; a thin fund means the venue is a demo.', base[4]!, base[5]!];
  }
  if (cat === 'Restaking') {
    return [base[0]!, base[1]!, 'Restake a small amount and enable one AVS; record the slashing conditions before enabling more.', 'Watch the EigenLayer dashboard for the AVS fee share and the restaker APR; an APR above 40 percent is a subsidy, not a yield.', base[4]!, base[5]!];
  }
  if (cat === 'Lending') {
    return [base[0]!, base[1]!, 'Supply one asset and borrow against it; measure the utilization rate and the liquidation threshold on the page.', 'Compare the borrow rate to the two nearest competitors; a rate that is half the market is either a subsidy or a trap.', base[4]!, base[5]!];
  }
  if (cat === 'Liquid Staking') {
    return [base[0]!, base[1]!, 'Deposit a small amount and verify the staking derivative trades within 1 percent of the underlying; a wider gap is a red flag.', 'Check the node operator set and the fee split; a single operator is a centralization risk, not a yield feature.', base[4]!, base[5]!];
  }
  return base;
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const wanted = new Set(snapshot.watchlist.map(slugOf).filter(Boolean));
  const rows: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    if (!wanted.has(p.slug)) continue;
    const tvl = nullNum(p.tvl_usd);
    if (tvl === null || tvl <= 0) continue;
    const mult = categoryMultiple(p.category);
    const mom = momentum(p.change_7d);
    const fresh = freshness(snapshot.as_of, p.listed_at);
    const spread = chainSpread(p.chains || []);
    const implied = Math.min(3 * tvl, tvl * mult * mom * fresh * spread);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains || [],
      rank: 0,
      implied_value_usd: Math.round(implied),
      tvl_usd: Math.round(tvl),
      momentum: Math.round(mom * 100) / 100,
      fee_30d_usd: p.fee_30d_usd === null ? null : Math.round(p.fee_30d_usd),
      emissions: p.emissions,
      farm_steps: farmStepsFor(p),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  let prev = -1;
  let prevVal = -1;
  rows.forEach((r, i) => {
    if (prevVal > 0 && r.implied_value_usd === prevVal) r.rank = prev;
    else { r.rank = i + 1; prev = i + 1; }
    prevVal = r.implied_value_usd;
  });
  const radar: RadarData = { rows, model: { formula: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3 x tvl', as_of: snapshot.as_of } };
  return { board: rows, radar };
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

export interface RadarData {
  rows: BoardRow[];
  model: { formula: string; as_of: string };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length === 0) return 'empty board';
  if (board.length > 4000) return 'board too large';
  const wanted = snapshot.watchlist.map(slugOf).filter(Boolean);
  const seen = new Set(board.map((r) => r.slug));
  for (const s of wanted) if (!seen.has(s)) return `missing ${s}`;
  let prev = Infinity;
  for (const r of board) {
    if (!Number.isFinite(r.implied_value_usd)) return `non-finite implied ${r.slug}`;
    if (r.implied_value_usd > prev) return `rank not decreasing at ${r.slug}`;
    prev = r.implied_value_usd;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length !== 6) return `farm steps ${r.slug}`;
    for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) return `farm step length ${r.slug}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

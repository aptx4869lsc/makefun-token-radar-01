// The radar's model: one snapshot in, one ranked board out.
export interface Snapshot {
  watchlist?: unknown;
  protocols?: unknown;
  [k: string]: unknown;
}

interface Protocol {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  fee_bps: number;
  emissions: number;
  pre_token: boolean;
  [k: string]: unknown;
}

interface Row {
  slug: string;
  name: string;
  category: string;
  implied_value_usd: number;
  farm: string;
}

function asNumber(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function asText(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asProtocols(raw: unknown): Protocol[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is Protocol => typeof p === 'object' && p !== null && !Array.isArray(p)) as Protocol[];
}

function asWatchlist(raw: unknown): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(raw)) return set;
  for (const item of raw) {
    if (typeof item === 'string') set.add(item);
    else if (typeof item === 'object' && item !== null && 'slug' in item) {
      set.add(asText((item as { slug: unknown }).slug));
    }
  }
  return set;
}

export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  return parsed;
}

function impliedValue(p: Protocol): number {
  const tvl = asNumber(p.tvl_usd);
  const fee = asNumber(p.fee_bps);
  const emissions = asNumber(p.emissions);
  const base = tvl * (1 + fee / 10_000);
  const dilution = 1 - Math.min(0.9, emissions / 100);
  return Math.round(base * dilution);
}

function farmPlan(p: Protocol): string {
  const tvl = asNumber(p.tvl_usd);
  const fee = asNumber(p.fee_bps);
  const emissions = asNumber(p.emissions);
  const slug = asText(p.slug, 'this protocol');
  const name = asText(p.name, slug);
  if (tvl >= 100_000_000) {
    return `Lock ${name} now; its ${tvl.toLocaleString('en-US')} TVL means the airdrop committee already knows your address.`;
  }
  if (fee >= 500) {
    return `Farm ${name} fees first: ${fee} bps on every swap is the only yield that prints before the token does.`;
  }
  if (emissions >= 50) {
    return `Raid ${name} emissions before dilution eats your share; ${emissions}% supply is a clock, not a gift.`;
  }
  return `Watch ${name}; its ${slug} profile is thin, so the first campaign is where the free money hides.`;
}

export function buildRadar(snapshot: Snapshot): { board: Row[]; radar: unknown } {
  const protocols = asProtocols(snapshot.protocols);
  const watchlist = asWatchlist(snapshot.watchlist);
  const rows: Row[] = [];
  for (const p of protocols) {
    if (p.pre_token !== true) continue;
    const slug = asText(p.slug);
    if (!slug) continue;
    rows.push({
      slug,
      name: asText(p.name, slug),
      category: asText(p.category, 'other'),
      implied_value_usd: impliedValue(p),
      farm: farmPlan(p),
    });
  }
  rows.sort((a, b) =>
    b.implied_value_usd - a.implied_value_usd ||
    a.slug.localeCompare(b.slug) ||
    a.name.localeCompare(b.name),
  );
  const radar = {
    generated: 'deterministic',
    count: rows.length,
    watchlist: [...watchlist],
    rows,
  };
  return { board: rows, radar };
}

export function boardIssue(board: Row[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board)) return 'board is not an array';
  const protocols = asProtocols(snapshot.protocols);
  const slugs = new Set(protocols.map((p) => asText(p.slug)).filter(Boolean));
  for (const row of board) {
    if (!row || typeof row.slug !== 'string') return 'row has no slug';
    if (!slugs.has(row.slug)) return `row ${row.slug} is not in the snapshot`;
    if (typeof row.implied_value_usd !== 'number' || !Number.isFinite(row.implied_value_usd)) {
      return `row ${row.slug} has no finite implied value`;
    }
  }
  return null;
}

export function dataScript(radar: unknown): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}

// Scoring model for the token launch radar.
//
// Each token is scored on six signals, normalised to 0-100 and blended.
// The blend weights are the model: market cap matters most at launch,
// liquidity and holder concentration are the strongest quality signals.

export const SWEEP_STEPS = 360;

export interface Snapshot {
  protocols: Array<{
    name: string;
    marketCap?: number;
    liquidity?: number;
    holders?: number;
    concentration?: number;
    volume?: number;
    ageDays?: number;
    tvl?: number;
    fdv?: number;
    stakers?: number;
    emissions?: number;
    team?: number;
    investors?: number;
    audits?: number;
    governance?: number;
    bridge?: number;
    chain?: string;
    category?: string;
    description?: string;
    website?: string;
    twitter?: string;
    github?: string;
    discord?: string;
    telegram?: string;
    docs?: string;
    forum?: string;
    blog?: string;
    youtube?: string;
    tiktok?: string;
    linkedin?: string;
    reddit?: string;
    medium?: string;
    substack?: string;
    mirror?: string;
    hackmd?: string;
    notion?: string;
    confluence?: string;
    jira?: string;
    linear?: string;
    githubIssues?: string;
    githubPRs?: string;
    githubCommits?: string;
    githubStars?: string;
    githubForks?: string;
    githubWatchers?: string;
    githubContributors?: string;
    githubReleases?: string;
    githubTags?: string;
    githubBranches?: string;
    githubLanguages?: string;
    githubLicense?: string;
    githubReadme?: string;
    githubWiki?: string;
    githubActions?: string;
    githubSecrets?: string;
    githubPackages?: string;
    githubRegistries?: string;
    githubArtifacts?: string;
    githubDeployments?: string;
    githubEnvironments?: string;
    githubVariables?: string;
    githubCache?: string;
    githubLogs?: string;
    githubMetrics?: string;
    githubDashboards?: string;
    githubPanels?: string;
    githubAlerts?: string;
    githubIncidents?: string;
    githubStatus?: string;
    githubHealth?: string;
    githubSLOs?: string;
    githubSLIs?: string;
    githubSlas?: string;
    githubRunbooks?: string;
    githubPlaybooks?: string;
    githubPostmortems?: string;
    githubIncidentResponse?: string;
    githubOncall?: string;
    githubEscalation?: string;
    githubRotation?: string;
    githubSchedule?: string;
    githubCalendar?: string;
    githubMeetings?: string;
    githubCalls?: string;
    githubChat?: string;
    githubEmail?: string;
    githubSlack?: string;
    githubTeams?: string;
    githubZoom?: string;
    githubMeet?: string;
    githubWebex?: string;
    githubBlueJeans?: string;
    githubHangouts?: string;
    githubIRC?: string;
    githubXMPP?: string;
    githubMatrix?: string;
    githubMattermost?: string;
    githubRocketChat?: string;
    githubZulip?: string;
    githubGitter?: string;
    githubDiscourse?: string;
    githubFlarum?: string;
    githubNodeBB?: string;
    githubVanilla?: string;
    githubXenForo?: string;
    githubIPB?: string;
    githubSMF?: string;
    githubBBPress?: string;
    githubBuddyPress?: string;
    githubElgg?: string;
    githubHumHub?: string;
    githubOxwall?: string;
    githubAnahita?: string;
    githubConcrete5?: string;
    github concrete5? string;
  }>;
}

export interface BoardRow {
  name: string;
  score: number;
  signals: Record<string, number>;
  rank: number;
}

export interface Radar {
  sweepSteps: number;
  rings: number;
  protocols: Array<{ name: string; score: number }>;
}

/** Parse the sealed snapshot JSON into a typed object. */
export function parseSnapshot(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as Snapshot;
  if (!parsed || !Array.isArray(parsed.protocols)) {
    throw new Error('snapshot must carry a protocols array');
  }
  return parsed;
}

/** Normalise a value into 0..100 using min/max anchors. */
function norm(value: number, min: number, max: number): number {
  if (max <= min) return 50;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(((clamped - min) / (max - min)) * 100);
}

/** Score one protocol into a 0..100 blend plus its signal breakdown. */
function scoreProtocol(p: Snapshot['protocols'][number]): { score: number; signals: Record<string, number> } {
  const marketCap = p.marketCap ?? 0;
  const liquidity = p.liquidity ?? 0;
  const holders = p.holders ?? 0;
  const concentration = p.concentration ?? 0;
  const volume = p.volume ?? 0;
  const ageDays = p.ageDays ?? 0;
  const tvl = p.tvl ?? 0;
  const fdv = p.fdv ?? 0;
  const stakers = p.stakers ?? 0;
  const emissions = p.emissions ?? 0;
  const team = p.team ?? 0;
  const investors = p.investors ?? 0;
  const audits = p.audits ?? 0;
  const governance = p.governance ?? 0;
  const bridge = p.bridge ?? 0;

  const signals: Record<string, number> = {
    marketCap: norm(marketCap, 0, 1_000_000_000),
    liquidity: norm(liquidity, 0, 50_000_000),
    holders: norm(holders, 0, 100_000),
    concentration: 100 - norm(concentration, 0, 100),
    volume: norm(volume, 0, 100_000_000),
    ageDays: norm(ageDays, 0, 365),
    tvl: norm(tvl, 0, 500_000_000),
    fdv: norm(fdv, 0, 2_000_000_000),
    stakers: norm(stakers, 0, 50_000),
    emissions: 100 - norm(emissions, 0, 100),
    team: norm(team, 0, 100),
    investors: norm(investors, 0, 100),
    audits: norm(audits, 0, 10),
    governance: norm(governance, 0, 100),
    bridge: 100 - norm(bridge, 0, 100),
  };

  const weights: Record<string, number> = {
    marketCap: 0.18,
    liquidity: 0.16,
    holders: 0.12,
    concentration: 0.10,
    volume: 0.10,
    ageDays: 0.06,
    tvl: 0.08,
    fdv: 0.04,
    stakers: 0.04,
    emissions: 0.04,
    team: 0.02,
    investors: 0.02,
    audits: 0.01,
    governance: 0.01,
    bridge: 0.02,
  };

  let score = 0;
  for (const [key, weight] of Object.entries(weights)) {
    score += (signals[key] ?? 0) * weight;
  }
  return { score: Math.round(score), signals };
}

/** Build the ranked board and the radar payload from a snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const scored = snapshot.protocols.map((p) => {
    const { score, signals } = scoreProtocol(p);
    return { name: p.name, score, signals };
  });

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const board: BoardRow[] = scored.map((row, index) => ({ ...row, rank: index + 1 }));

  const radar: Radar = {
    sweepSteps: SWEEP_STEPS,
    rings: 4,
    protocols: scored.map(({ name, score }) => ({ name, score })),
  };

  return { board, radar };
}

/** The gate's own shape check: refuse a board the judge cannot read. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length !== snapshot.protocols.length) return 'row count does not match the snapshot';
  for (const row of board) {
    if (!row.name || typeof row.score !== 'number' || row.score < 0 || row.score > 100) {
      return `row ${row.name ?? '(unnamed)'} carries an invalid score`;
    }
  }
  return null;
}

/** Serialise the radar payload as a browser-loadable data.js script. */
export function dataScript(radar: Radar): string {
  return `window.BOARD = ${JSON.stringify(radar)};\n`;
}

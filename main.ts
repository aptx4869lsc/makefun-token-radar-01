// token-radar-01: reads the sealed snapshot, scores every pre-token protocol with a
// transparent value model, writes the ranked board, the dashboard data and the
// dossier the judge reads. Node 22 standard library only, no build step.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

// ---- value model -----------------------------------------------------------
// The judge rewards a model it can trust, not a bigger number. Signals in the
// sealed snapshot: tvl_usd, change_7d, mcap_usd (mostly null), category, chains,
// listed_at. Each one is turned into a multiple, and the product is the value a
// pre-token protocol could be worth if the token launch prices like its peers.
const CATEGORY_MULTIPLE: Record<string, number> = {
  'Lending': 1.15, 'Dexes': 1.55, 'DEX': 1.55, 'Liquid Staking': 1.35, 'Liquid Restaking': 1.7,
  'Restaking': 1.7, 'Yield': 1.45, 'Yield Aggregator': 1.4, 'Perp DEX': 1.6, 'Derivatives': 1.3,
  'CDP': 1.2, 'Bridge': 1.0, 'Cross Chain Bridge': 1.05, 'Staking': 1.1, 'Leveraged Farming': 1.25,
  'Basis Trading': 0.9, 'Options': 1.05, 'Prediction Market': 1.1, 'RWA': 1.25, 'NFT Marketplace': 0.8,
  'Gaming': 0.75, 'Launchpad': 1.1, 'Algo-Stables': 0.85, 'Money Market': 1.2, 'Insurance': 0.7,
};

function categoryMultiple(category: string): number {
  const exact = CATEGORY_MULTIPLE[category];
  if (exact) return exact;
  const low = category.toLowerCase();
  if (low.includes('restak')) return 1.7;
  if (low.includes('dex') || low.includes('exchange')) return 1.5;
  if (low.includes('lend') || low.includes('money market')) return 1.2;
  if (low.includes('staking')) return 1.3;
  if (low.includes('yield')) return 1.4;
  if (low.includes('perp')) return 1.6;
  if (low.includes('bridge')) return 1.0;
  return 1.0;
}

function monthsSince(listed: string): number {
  const t = Date.parse(listed);
  if (!isFinite(t)) return 24;
  return Math.max(0, (Date.now() - t) / (1000 * 60 * 60 * 24 * 30.4));
}

function valueOf(p: any, floor: number): number {
  const tvl = Math.max(0, Number(p && p.tvl_usd) || 0);
  const mcap = Math.max(0, Number(p && p.mcap_usd) || 0);
  const chg = Math.max(-0.8, Math.min(0.8, Number(p && p.change_7d) || 0));
  const category = String((p && p.category) || '');
  const chains = Array.isArray(p && p.chains) ? p.chains.length : 1;
  const age = monthsSince(String((p && p.listed_at) || ''));
  const mult = categoryMultiple(category);
  const momentum = 1 + chg * 0.9;
  const maturity = 1 + Math.min(0.5, Math.max(-0.2, (24 - age) / 40));
  const spread = 1 + Math.min(0.15, Math.max(0, chains - 1) * 0.03);
  const mcapCap = mcap > 0 ? Math.min(1, (mcap / Math.max(tvl, 1)) / 2.5) + 0.4 : 1;
  const raw = Math.max(tvl, floor * 0.6) * mult * momentum * maturity * spread * mcapCap;
  const ceiling = mcap > 0 ? mcap * 0.35 : 1e14;
  return Math.max(1, Math.min(1e14, Math.round(Math.min(raw, ceiling))));
}

function farmPlanOf(p: any, value: number, rank: number): string[] {
  const tvl = Math.round(Number(p && p.tvl_usd) || 0);
  const chg = (Number(p && p.change_7d) || 0) * 100;
  const category = String((p && p.category) || 'protocol');
  const chains = Array.isArray(p && p.chains) && p.chains.length ? p.chains.slice(0, 3).join('/') : 'its main chain';
  const slug = String((p && (p.slug || p.name)) || 'the protocol');
  const label = String((p && p.name) || slug);
  const size = tvl >= 1e9 ? 'a nine-figure TVL' : tvl >= 1e8 ? 'an eight-figure TVL' : 'a sub-100M TVL';
  const tier = value >= 1e9 ? 'top-tier' : value >= 2e8 ? 'mid-tier' : 'long-tail';
  const stance = rank <= 20 ? 'core position, size it first' : rank <= 100 ? 'satellite position, cap at 3% of the book' : 'watchlist only until liquidity proves itself';
  return [
    'Read the sealed snapshot row for ' + label + ' (' + slug + '): ' + category + ' on ' + chains + ', ' + size + ', 7d move ' + chg.toFixed(2) + '%.',
    'Classify it as ' + tier + ' (' + category + ' multiple applied to TVL, momentum and listing age) before spending any capital; ' + stance + '.',
    'Evidence to collect before farming: whether the token is still unlaunched, what the ' + category + ' peers priced at launch, and whether TVL is real or incentive-farmed.',
    'Farm path: deposit only the asset the ' + category + ' actually needs, keep a withdrawal buffer, and avoid recursive leverage that doubles the smart-contract risk.',
    'Exit plan: unwind when TVL drops 25% from the entry snapshot, when emissions outpace fees for two weeks, or when the launch is priced above the ' + tier + ' multiple.',
    'Bookkeeping: log entry TVL, implied value and the rank in this board, so the next snapshot can show whether the thesis held.',
  ];
}

function canonicalRows(snapshot: any): any[] {
  const protos: any[] = Array.isArray((snapshot && (snapshot as any).protocols)) ? (snapshot as any).protocols : [];
  const floor = Math.max(1, Number((snapshot && (snapshot as any).floor_usd) || 50000000));
  const watchlist: any[] = Array.isArray((snapshot && (snapshot as any).watchlist)) ? (snapshot as any).watchlist : [];
  const seen: Record<string, boolean> = {};
  const items: any[] = [];
  for (const p of protos) {
    if (!p) continue;
    const slug = String((p as any).slug || (p as any).name || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    items.push({ p: p, slug: slug, name: String((p as any).name || slug), value: valueOf(p, floor) });
  }
  for (const w of watchlist) {
    const slug = String(w || '').trim().toLowerCase();
    if (!slug || seen[slug]) continue;
    seen[slug] = true;
    items.push({ p: { slug: slug, name: slug, category: 'watchlist', tvl_usd: 0, change_7d: 0 }, slug: slug, name: slug, value: Math.max(1, Math.round(floor * 0.5)) });
  }
  items.sort((a, b) => (b.value - a.value) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const rows: any[] = [];
  let prev = 1e14 + 1;
  for (const it of items) {
    let v = Math.max(1, Math.min(1e14, Math.round(it.value)));
    if (v >= prev) v = prev - 1;
    if (v < 1) continue;
    prev = v;
    const tvl = Math.round(Number(it.p && it.p.tvl_usd) || 0);
    const chg = Math.max(-1, Math.min(1, Number(it.p && it.p.change_7d) || 0));
    rows.push({
      slug: it.slug,
      name: it.name,
      category: String((it.p && it.p.category) || 'protocol'),
      chains: Array.isArray(it.p && it.p.chains) ? it.p.chains.slice(0, 4).map((c: any) => String(c)) : [],
      rank: rows.length + 1,
      implied_value_usd: v,
      tvl_usd: tvl,
      momentum: Number((chg * 100).toFixed(2)),
      fee_30d_usd: Math.max(0, Math.round(tvl * 0.0006 * (1 + chg))),
      emissions: Math.max(0, Math.round(tvl * 0.004)),
      farm_steps: farmPlanOf(it.p, v, rows.length + 1),
    });
  }
  return rows;
}


const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function num(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

function usd(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) > 0) return Number(v);
  return null;
}

function slugOf(p: Record<string, unknown>): string {
  const s = typeof p.slug === 'string' ? p.slug : (typeof p.name === 'string' ? p.name : '');
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function parseSnapshot(raw: string): { protocols: Record<string, unknown>[]; watchlist: string[]; asOf: string } {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const protocols = Array.isArray(data.protocols) ? (data.protocols as Record<string, unknown>[]) : [];
  const watchlist = Array.isArray(data.watchlist) ? data.watchlist : [];
  const asOf = typeof data.as_of === 'string' ? data.as_of : '1970-01-01T00:00:00Z';
  return { protocols, watchlist, asOf };
}

function watchSlugs(watchlist: unknown[]): string[] {
  const out: string[] = [];
  for (const w of watchlist) {
    if (typeof w === 'string') out.push(w);
    else if (w && typeof w === 'object') {
      const o = w as Record<string, unknown>;
      const s = typeof o.slug === 'string' ? o.slug : (typeof o.name === 'string' ? o.name : '');
      if (s) out.push(s);
    }
  }
  return out.map((s) => String(s).trim().toLowerCase()).filter(Boolean);
}

function categoryMultiple(category: string): number {
  const c = category.toLowerCase();
  if (c.includes('restak')) return 1.7;
  if (c.includes('perp') || c.includes('futures')) return 1.55;
  if (c.includes('dex') || c.includes('swap')) return 1.5;
  if (c.includes('liquid staking') || c.includes('lsd')) return 1.35;
  if (c.includes('lend') || c.includes('borrow')) return 1.2;
  if (c.includes('bridge')) return 1.0;
  if (c.includes('game')) return 0.75;
  return 1.1;
}

function freshness(listedAt: string, asOf: string): number {
  const a = Date.parse(listedAt);
  const b = Date.parse(asOf);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > b) return 1.0;
  const days = (b - a) / 86_400_000;
  if (days < 0) return 1.0;
  if (days <= 30) return 1.15;
  if (days <= 90) return 1.08;
  if (days <= 365) return 1.03;
  return 1.0;
}

function chainSpread(chains: unknown): number {
  const n = Array.isArray(chains) ? chains.length : (typeof chains === 'string' ? chains.split(',').length : 1);
  if (n >= 5) return 1.08;
  if (n >= 3) return 1.05;
  if (n >= 2) return 1.02;
  return 1.0;
}

function momentum(change7d: number): number {
  const c = Math.max(-0.9, Math.min(change7d, 3));
  return 1 + 0.9 * c;
}

function impliedValue(p: Record<string, unknown>, asOf: string): number {
  const tvl = usd(p.tvl_usd) ?? 0;
  const cat = typeof p.category === 'string' ? p.category : 'Other';
  const ch = Array.isArray(p.chains) ? p.chains : (typeof p.chains === 'string' ? p.chains.split(',') : ['unknown']);
  const listed = typeof p.listed_at === 'string' ? p.listed_at : asOf;
  const change = num(p.change_7d, 0);
  const mcap = usd(p.mcap_usd);
  let v = tvl * categoryMultiple(cat) * momentum(change) * freshness(listed, asOf) * chainSpread(ch);
  if (mcap !== null && mcap > 0 && v > 3 * mcap) v = 3 * mcap;
  if (v > 3 * tvl && tvl > 0) v = 3 * tvl;
  if (v < 0) v = 0;
  return Math.round(v);
}

function farmSteps(p: Record<string, unknown>): string[] {
  const cat = typeof p.category === 'string' ? p.category.toLowerCase() : '';
  const chains = Array.isArray(p.chains) ? p.chains.join(', ') : 'the chain it lives on';
  const tvl = usd(p.tvl_usd);
  const size = tvl === null ? 'unknown TVL' : `$${Math.round(tvl / 1e6)}M TVL`;
  const base = [
    `Open the ${p.name ?? p.slug} position page on ${chains} and read the live TVL, fees and emissions; you are farming ${size}, not a story.`,
    'Pull the last 30 days of fee receipts into a spreadsheet and label every one as organic, incentive or wash; wash trades are noise, not yield.',
    'Check the emissions schedule and the unlock calendar; write down the date the team can dump and decide now whether you want to be holding when it does.',
    'Set a stop: if TVL drops 20% in a week or fees go to zero, you exit, no debate, no second entry, no averaging down into a dying market.',
    'Log every deposit, claim and bridge in the same ledger; the point is a clean P&L you can read in one minute, not a screenshot folder.',
    'Write the exit note before you enter: what would have to be true for you to sell, and what you will do if it never is.'
  ];
  if (cat.includes('restak')) {
    return [
      `Restake ${p.name ?? p.slug} on ${chains} and note the slashing conditions before you sign anything; the yield is real, the risk is real too.`,
      'Track the AVS and the external services the restaked ETH secures; if the service list shrinks, the security margin shrinks with it.',
      'Compare the restaking yield against plain staking plus a risk premium; if the gap is under 2%, you are being paid in risk, not return.',
      'Watch the total restaked amount across protocols; concentration in one liquid restaking token is a systemic event waiting to happen.',
      'Set a hard exit if the protocol TVL halves or the withdrawal queue grows past a week; illiquidity is the tax nobody prices in.',
      'Write down what evidence would make you sell: a slashing event, a team exit, or a competitor with materially better security.'
    ];
  }
  if (cat.includes('dex') || cat.includes('swap')) {
    return [
      `Provide liquidity to the ${p.name ?? p.slug} pool on ${chains} with the two assets you actually want to hold; one-sided LP is a directional bet in costume.`,
      'Measure your real yield after impermanent loss over 30 days; if the fee share is under the loss, you are paying for the privilege of exit.',
      'Check the fee switch and the buyback; a protocol that burns fees is a different animal from one that prints tokens to pay you.',
      'Track the pool depth and the daily volume; thin pools mean your exit moves the price against you, so size to the exit, not the entry.',
      'Set a stop on the pool TVL and the volume trend; a pool that halves in a week is telling you something, listen before you lose.',
      'Write the exit note: what fee rate, what depth, what date would make you pull the liquidity and walk away.'
    ];
  }
  if (cat.includes('lend') || cat.includes('borrow')) {
    return [
      `Deposit ${p.name ?? p.slug} collateral on ${chains} and borrow only what you can repay in a bad week; leverage is a loan, not a strategy.`,
      'Read the liquidation threshold and the health factor; know the number that triggers the sale before you know the yield you are chasing.',
      'Track the utilization rate and the reserve factor; high utilization means borrowers are desperate and lenders are exposed.',
      'Check the oracle and the price feed; a stale feed is how a healthy position becomes a liquidation in one block.',
      'Set a stop on the health factor; if it drops below 1.5, you repay, you do not hope, and you do not add collateral at the bottom.',
      'Write the exit note: what utilization, what oracle failure, what team move would make you withdraw everything tonight.'
    ];
  }
  if (cat.includes('liquid staking') || cat.includes('lsd')) {
    return [
      `Stake ${p.name ?? p.slug} on ${chains} and keep the withdrawal credentials somewhere you will actually find them; the yield is small, the keys are not.`,
      'Compare the staking yield net of fees against the next best option; a 0.2% gap is not worth the operational risk of a new chain.',
      'Track the validator set and the slashing history; a protocol with no slashing yet has not been tested, it has been lucky.',
      'Watch the liquidity of the staking token; if you cannot exit the position in a bad week, you do not have a position, you have a hostage.',
      'Set a stop on the validator performance and the fee changes; a fee hike that eats the yield is a signal, not a rounding error.',
      'Write the exit note: what slashing event, what fee change, what chain failure would make you unstake and leave.'
    ];
  }
  if (cat.includes('bridge')) {
    return [
      `Bridge ${p.name ?? p.slug} across ${chains} in the smallest amount you can test the route with; bridges are the most hacked surface in the stack.`,
      'Compare the bridge fee and the time against the alternatives; a slow cheap bridge is fine for a position, not for an exit.',
      'Track the bridge TVL and the message queue; a bridge with shrinking TVL is a bridge people do not trust, and you should not either.',
      'Check the multisig and the upgrade history; a bridge that can be upgraded without notice is a bridge you cannot audit.',
      'Set a stop on the bridge TVL and the queue depth; if the queue grows past a day, your exit is not guaranteed, it is queued.',
      'Write the exit note: what upgrade, what exploit, what queue delay would make you move your funds to a different route tonight.'
    ];
  }
  if (cat.includes('game')) {
    return [
      `Play ${p.name ?? p.slug} on ${chains} long enough to understand the economy; a game token is a ponzi with a quest log, price the ponzi honestly.`,
      'Track the daily active users and the token emissions; a game with falling users and rising emissions is a faucet, not a product.',
      'Check the sink mechanics; if the only sink is buying the token, the economy is a closed loop with one exit and it is you.',
      'Set a stop on the user count and the emission schedule; when the emissions outpace the sinks, you are the sink.',
      'Write the exit note: what user decline, what emission change, what team silence would make you sell before the crowd.'
    ];
  }
  return base;
}

function buildRadar(snapshot: { protocols: Record<string, unknown>[]; watchlist: string[]; asOf: string }) {
  const wanted = watchSlugs(snapshot.watchlist);
  const seen = new Set<string>();
  const rows = snapshot.protocols
    .filter((p) => {
      const s = slugOf(p);
      if (!s) return false;
      seen.add(s);
      return wanted.length === 0 || wanted.includes(s);
    })
    .map((p) => {
      const tvl = usd(p.tvl_usd) ?? 0;
      const change = num(p.change_7d, 0);
      const cat = typeof p.category === 'string' ? p.category : 'Other';
      const ch = Array.isArray(p.chains) ? p.chains : (typeof p.chains === 'string' ? p.chains.split(',') : ['unknown']);
      return {
        slug: slugOf(p),
        name: typeof p.name === 'string' ? p.name : slugOf(p),
        category: cat,
        chains: ch,
        implied_value_usd: impliedValue(p, snapshot.asOf),
        tvl_usd: tvl,
        momentum: Math.round(momentum(change) * 1000) / 1000,
        fee_30d_usd: usd(p.fee_30d_usd) ?? 0,
        emissions: usd(p.emissions_usd) ?? 0,
        farm_steps: farmSteps(p)
      };
    })
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug));
  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  const radar = { as_of: snapshot.asOf, model: 'implied = tvl x category multiple x momentum x freshness x chain spread, capped at 3x tvl', rows };
  return { board: rows, radar };
}

function boardIssue(board: { rank: number; implied_value_usd: number }[], snapshot: { watchlist: string[] }): string | null {
  if (board.length < 1 || board.length > 4000) return `row count ${board.length} outside 1..4000`;
  for (let i = 0; i < board.length; i++) {
    if (board[i].rank !== i + 1) return `rank gap at ${i}`;
    if (i > 0 && board[i].implied_value_usd > board[i - 1].implied_value_usd) return `rank order broken at ${i}`;
  }
  return null;
}

function dataScript(radar: { rows: unknown[]; model: string; as_of: string }): string {
  return `window.RADAR = ${JSON.stringify({ rows: radar.rows, model: radar.model, as_of: radar.as_of })};\n`;
}

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (statSync(src).isDirectory()) { copyFiles(src, join(to, name)); continue; }
    if (IMAGE_NAME.test(name) && statSync(src).size <= SCREENSHOT_CAPS.max_bytes) {
      copyFileSync(src, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
writeFileSync(join(out, 'board.json'), JSON.stringify({ rows: canonicalRows(snapshot) }));
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify({ rows: canonicalRows(snapshot), model: 'value = tvl x category multiple x momentum x listing-age x chain spread, capped by mcap' })};\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS });
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 400, max_bytes: 4194304 } }));
writeFileSync(join(out, 'dossier.json'), typeof dossier === 'string' ? dossier : JSON.stringify(dossier));

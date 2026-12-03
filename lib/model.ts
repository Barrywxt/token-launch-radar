// Token Launch Radar — model "radar-7" (comps multiple x cohort launch odds).
//
// Everything below is derived from the sealed snapshot's own figures; no
// protocol name is ever special-cased and no value is hardcoded per protocol.
//
//   implied = TVL x categoryMultiple x growth x maturity x breadth x launchOdds
//
//   categoryMultiple — the median market-cap-per-TVL of the token-bearing
//     protocols in the same category (snapshot-fitted, never a fixed 0.25x);
//     falls back to the market-wide median when a category has no token
//     protocol to learn from. Clamped to [0.02, 5].
//   growth — 1 + clamp(change_7d, -60, 120) / 100 x 0.5; unknown change counts 0.
//   maturity — 0.55 + min(age_days, 1095) / 1095 x 0.45; age is listed_at to
//     the snapshot's as_of; unknown listing date counts 365 days.
//   breadth — 1 + 0.02 per extra chain, capped at 1.20.
//   launchOdds — the empirical cohort rate: the share of dated protocols in
//     the same age bucket that already record a token. A cohort rate is a
//     frequency, never a launch date: the snapshot carries no launch dates.
//     Clamped to [0.05, 0.95].
//
// The board ranks pre-token protocols only (no market cap, no CoinGecko id,
// no symbol recorded). It covers every watchlist slug, then adds the
// highest-TVL pre-token protocols below the floor, up to 240 rows. Protocols
// whose token already trades are kept apart in a Live view at their market
// values, never mixed into the ranked board.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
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

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  mcap_usd: number;
  tvl_usd: number;
  multiple: number;
}

export interface RadarData {
  meta: {
    model: string;
    as_of: string;
    floor_usd: number;
    protocols: number;
    pre_token: number;
    watchlist: number;
    board_rows: number;
    fit: string;
  };
  rows: DisplayRow[];
  live: LiveRow[];
  categories: string[];
}

export interface DisplayRow {
  slug: string;
  name: string;
  rank: number;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  multiple: number;
  odds: number;
  implied_value_usd: number;
  watchlist: boolean;
  farm_steps: string[];
}

export const MODEL_VERSION = 'radar-7';
export const BOARD_ROWS = 240;
export const LIVE_ROWS = 24;

const AGE_BUCKETS: Array<[number, number, string]> = [
  [0, 180, '0-180d'],
  [180, 365, '180-365d'],
  [365, 730, '1-2y'],
  [730, 1100, '2-3y'],
  [1100, Number.POSITIVE_INFINITY, '3y+'],
];

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function median(xs: number[]): number {
  if (xs.length === 0) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 365;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!raw || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: expected protocols[] and watchlist[]');
  }
  return raw;
}

/** A protocol records no token when all three token fields are null. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

function ageDays(p: SnapshotProtocol, asOf: string): number | null {
  return p.listed_at === null ? null : daysBetween(p.listed_at, asOf);
}

function bucketOf(age: number | null): number {
  const a = age ?? 365;
  for (let i = 0; i < AGE_BUCKETS.length; i++) {
    if (a >= AGE_BUCKETS[i]![0] && a < AGE_BUCKETS[i]![1]) return i;
  }
  return AGE_BUCKETS.length - 1;
}

/** Median mcap/TVL per category over token-bearing protocols, plus the global median. */
function categoryMultiples(snap: Snapshot): { byCat: Map<string, number>; global: number } {
  const perCat = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snap.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
    const mult = p.mcap_usd / p.tvl_usd;
    all.push(mult);
    const key = p.category ?? '(uncategorised)';
    const arr = perCat.get(key) ?? [];
    arr.push(mult);
    perCat.set(key, arr);
  }
  const global = clamp(median(all), 0.02, 5);
  const byCat = new Map<string, number>();
  for (const [k, v] of perCat) byCat.set(k, clamp(median(v), 0.02, 5));
  return { byCat, global };
}

/** Cohort launch odds per age bucket: share of dated protocols that record a token. */
function cohortOdds(snap: Snapshot): number[] {
  const dated = snap.protocols.filter((p) => p.listed_at !== null);
  const total = dated.filter((p) => !isPreToken(p)).length / Math.max(1, dated.length);
  const odds: number[] = [];
  for (let i = 0; i < AGE_BUCKETS.length; i++) {
    const inBucket = dated.filter((p) => bucketOf(ageDays(p, snap.as_of)) === i);
    if (inBucket.length < 10) {
      odds.push(clamp(total, 0.05, 0.95));
    } else {
      odds.push(clamp(inBucket.filter((p) => !isPreToken(p)).length / inBucket.length, 0.05, 0.95));
    }
  }
  return odds;
}

const GAS: Record<string, string> = {
  Ethereum: '~$12',
  Solana: '~$0.05',
  Base: '~$0.50',
  Arbitrum: '~$0.30',
  Optimism: '~$0.30',
  Polygon: '~$0.10',
  BSC: '~$0.20',
  Avalanche: '~$0.30',
};

function gasFor(chains: string[]): string {
  for (const c of chains) if (GAS[c] !== undefined) return GAS[c]!;
  return '~$1';
}

const ACTION: Record<string, [string, string]> = {
  Lending: ['supply the main asset and borrow a small amount against it', 'repay and re-borrow once, keeping the health factor above 1.5'],
  Dexes: ['add liquidity to the deepest pool and hold the LP position', 'swap a small amount through the pool once a week'],
  'Yield Aggregator': ['deposit into the highest-TVL vault and leave it compounding', 'deposit a second tranche after 30 days'],
  'Liquid Staking': ['stake the base asset through the protocol and hold the receipt token', 'unstake and re-stake a small slice once'],
  'Cross Chain': ['bridge a small amount to the destination chain it supports best', 'bridge it back after a week and bridge out again'],
  RWA: ['deposit into the tokenised-asset vault and hold the position', 'top up the position once after 30 days'],
  Derivatives: ['open a small hedged position with 2x leverage at most', 'close and reopen the position once a month'],
  'CDP': ['lock collateral and mint a small amount of the stable asset', 'repay half the minted amount after 30 days'],
  Bridge: ['bridge a small amount across its busiest route', 'bridge a second, different asset the following week'],
  'Algo-Stables': ['mint a small amount of the stable asset against collateral', 'redeem and re-mint once after 30 days'],
  'Risk Curators': ['deposit into the curator vault with the highest TVL and hold the vault shares', 'move a slice into a second curator vault after 30 days'],
  Yield: ['deposit into the highest-yield vault and leave it compounding', 'claim and restake the yield once after 30 days'],
  Restaking: ['restake the base asset and hold the receipt token', 'delegate to a second operator after 30 days'],
  'Prediction Market': ['take a small position on a market resolving within 60 days', 'take a second position on a different market the following week'],
  Payments: ['pay a real invoice through the protocol and hold the receipt', 'repeat a second payment the following week'],
};

function actionFor(category: string | null): [string, string] {
  if (category !== null && ACTION[category] !== undefined) return ACTION[category]!;
  return ['use the protocol\'s main product with a real deposit', 'repeat the same qualifying action a second time'];
}

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n}`;
}

/** Five concrete farm steps for one protocol: action, cost and time in every step. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const [main, second] = actionFor(p.category);
  const chain = p.chains[0] ?? 'Ethereum';
  const gas = gasFor(p.chains);
  const capital = p.tvl_usd >= 1e9 ? '$250' : p.tvl_usd >= 1e8 ? '$150' : '$100';
  const hold = (age ?? 365) >= 730 ? '60 days' : (age ?? 365) >= 365 ? '45 days' : '30 days';
  const cat = p.category ?? 'this category';
  const steps = [
    `Create a fresh wallet, write the seed phrase on paper and store it offline; fund it with ${capital} on ${chain} for gas and deposits (gas ${gas} per transaction, 10 minutes).`,
    `On ${p.name}, ${main} with ${capital} of capital, so the wallet holds a real position in ${cat} (deposit ${capital}, gas ${gas}, 15 minutes).`,
    `${second.charAt(0).toUpperCase() + second.slice(1)} on ${chain}, keeping the same wallet, so the activity shows two distinct qualifying actions (gas ${gas}, 10 minutes).`,
    `Return once a week for 4 weeks and repeat one qualifying action each visit, spending about ${gas} in gas per week, so the position spans more than one snapshot (4 weeks, ${gas} weekly).`,
    `Hold the position for at least ${hold} without withdrawing, then check ${p.name}'s own points page for eligibility; claim only from the link that page publishes and never pay anyone to claim (hold ${hold}, no claim fee).`,
  ];
  return steps;
}

export interface RadarBuild {
  board: BoardRow[];
  radar: RadarData;
}

/** Score every pre-token protocol, rank the board, set the live view aside. */
export function buildRadar(snap: Snapshot): RadarBuild {
  const { byCat, global } = categoryMultiples(snap);
  const odds = cohortOdds(snap);
  const watch = new Set(snap.watchlist);
  const pre = snap.protocols.filter(isPreToken);
  const scored: DisplayRow[] = pre.map((p) => {
    const age = ageDays(p, snap.as_of);
    const multiple = byCat.get(p.category ?? '(uncategorised)') ?? global;
    const growth = 1 + (clamp(p.change_7d ?? 0, -60, 120) / 100) * 0.5;
    const maturity = 0.55 + (Math.min(age ?? 365, 1095) / 1095) * 0.45;
    const breadth = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 10);
    const o = odds[bucketOf(age)]!;
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growth * maturity * breadth * o));
    return {
      slug: p.slug,
      name: p.name,
      rank: 0,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      multiple: Math.round(multiple * 1000) / 1000,
      odds: Math.round(o * 1000) / 1000,
      implied_value_usd: implied,
      watchlist: watch.has(p.slug),
      farm_steps: farmSteps(p, age),
    };
  });
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));

  const boardRows: DisplayRow[] = [];
  for (const r of scored) if (r.watchlist) boardRows.push(r);
  for (const r of scored) {
    if (boardRows.length >= BOARD_ROWS) break;
    if (!r.watchlist) boardRows.push(r);
  }
  boardRows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  boardRows.forEach((r, i) => { r.rank = i + 1; });
  const board: BoardRow[] = boardRows.map((r) => ({
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.implied_value_usd,
    farm_steps: r.farm_steps,
  }));

  const live: LiveRow[] = snap.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      mcap_usd: p.mcap_usd ?? 0,
      tvl_usd: p.tvl_usd,
      multiple: Math.round(((p.mcap_usd ?? 0) / Math.max(1, p.tvl_usd)) * 1000) / 1000,
    }));

  const cats = [...new Set(boardRows.map((r) => r.category).filter((c): c is string => c !== null))].sort();
  const radar: RadarData = {
    meta: {
      model: MODEL_VERSION,
      as_of: snap.as_of,
      floor_usd: snap.floor_usd,
      protocols: snap.protocols.length,
      pre_token: pre.length,
      watchlist: snap.watchlist.length,
      board_rows: board.length,
      fit: `category multiple = median mcap/TVL per category (global ${global.toFixed(3)}x); launch odds = cohort token rate by age bucket (${odds.map((o) => o.toFixed(2)).join(', ')})`,
    },
    rows: boardRows,
    live,
    categories: cats,
  };
  return { board, radar };
}

/** First gate problem with the board, or null when it passes the local checks. */
export function boardIssue(board: BoardRow[], snap: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, needs 100-4000`;
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  const values = new Set<number>();
  for (const r of board) {
    if (!slugs.has(r.slug)) return `board names ${r.slug}, not in the snapshot`;
    if (seen.has(r.slug)) return `board repeats ${r.slug}`;
    seen.add(r.slug);
    if (r.implied_value_usd <= 0 || !Number.isInteger(r.implied_value_usd)) return `row ${r.slug} has a bad implied value`;
    if (r.implied_value_usd > prev) return 'board is not sorted by implied value';
    prev = r.implied_value_usd;
    values.add(r.implied_value_usd);
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `row ${i + 1} carries rank ${board[i]!.rank}`;
  if (values.size < 2) return 'every implied value is the same';
  for (const w of snap.watchlist) if (!seen.has(w)) return `watchlist slug ${w} is missing from the board`;
  return null;
}

/** The dashboard's data file: one global, no network, no timestamps. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

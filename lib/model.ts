// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds the
// strongest pre-token protocols below it: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol). The
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed
// into the ranked board.
//
// Implied value is a peer-multiple model, derived entirely from the snapshot's own figures:
//
//   peer_multiple = exp( (n * median(ln mcap/tvl in the protocol's category)
//                          + K * median(ln mcap/tvl across all tokened protocols)) / (n + K) )
//                   -- n = tokened protocols in that category, K = 6; a thin sample is pulled back
//                      to the whole market's median, so one lucky peer cannot set a category's price
//   base          = tvl_usd * peer_multiple
//   growth_mult   = 1 + clamp(change_7d, -60%, +120%) / 100 * 0.50        (unreported: neutral 1.00)
//   longevity_mult= 1 + 0.35 * min(age_years, 3) / 3                     (unlisted: 1.5y credit)
//   size_mult     = clamp( (tvl_usd / 100M) ^ 0.12, 0.85, 1.18 )
//   implied       = max(1, round(base * growth_mult * longevity_mult * size_mult))
//
// No protocol name is ever special-cased: the same function scores every row, and every constant the
// model uses is stated on the dashboard and shown working inside each row's detail view.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  shrink_k: number;
  min_peer_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  longevity_strength: number;
  longevity_max_years: number;
  unknown_age_years: number;
  size_exponent: number;
  size_ref_tvl: number;
  size_min: number;
  size_max: number;
  /** The decimals every published multiplier is rounded to before it is multiplied. */
  multiplier_decimals: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 6,
  min_peer_multiple: 0.03,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  longevity_strength: 0.35,
  longevity_max_years: 3,
  unknown_age_years: 1.5,
  size_exponent: 0.12,
  size_ref_tvl: 100_000_000,
  size_min: 0.85,
  size_max: 1.18,
  multiplier_decimals: 4,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'peer-multiple-2';

/** How many rows the board carries in all (100 to 150; the watchlist is always inside). */
export const BOARD_ROWS = 130;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A peer estimate for one category: what the tokened protocols there say a TVL dollar is worth. */
export interface PeerEstimate {
  category: string;
  /** How many tokened protocols in the snapshot price the category. */
  sample: number;
  /** Their raw median mcap/tvl, before shrinkage; null when the category has no tokened protocol. */
  raw_multiple: number | null;
  /** The shrunk multiple the model actually applies. */
  multiple: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_sample: number;
    category_raw_multiple: number | null;
    base_value_usd: number;
    growth_pct: number;
    growth_multiplier: number;
    longevity_multiplier: number;
    size_multiplier: number;
    age_years: number;
  };
  farm_steps: string[];
}

/** A board row's compact form for data.js: the same numbers, plus the farm plan verbatim. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  on_watchlist: boolean;
  implied_value_usd: number;
  model: BoardRow['model'];
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  symbol: string | null;
}

/** Everything the dashboard needs: the board, the live set, the peers and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  tokened_size: number;
  global_multiple: number;
  peers: PeerEstimate[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const YEAR_DAYS = 365.25;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A median over numbers, in natural order; null when the list is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = values.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

// The house's own shape of a pre-token subject, applied to every protocol alike: no token on record,
// not an exchange, not a wrapped/staked/bridged wrapper of one that trades, not a versioned pool of
// another protocol. These are rules over the record, never a list of names.
const WRAP_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX', 'Staking Pool',
]);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAP_WORDS = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

/** Whether a protocol is one the radar may rank: pre-token, and not a wrapper of a trading token. */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !WRAP_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED.test(p.name) &&
    !WRAP_WORDS.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

/**
 * The peer multiples, category by category, out of the tokened protocols the snapshot itself prices.
 * A category's median log mcap/tvl is shrunk toward the whole market's median log mcap/tvl with
 * weight K/(n+K), so a category priced by one protocol leans mostly on the market.
 */
export function peerTable(snapshot: Snapshot, model: ModelConstants = MODEL): { peers: PeerEstimate[]; globalMultiple: number } {
  const logs: number[] = [];
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0 || p.mcap_usd <= 0) continue;
    const log = Math.log(p.mcap_usd / p.tvl_usd);
    logs.push(log);
    const key = p.category ?? 'Uncategorized';
    const list = byCategory.get(key);
    if (list === undefined) byCategory.set(key, [log]);
    else list.push(log);
  }
  const globalLog = median(logs) ?? Math.log(0.15);
  const globalMultiple = Math.exp(globalLog);
  const peers: PeerEstimate[] = [];
  for (const [category, list] of byCategory) {
    const n = list.length;
    const rawLog = median(list)!;
    const shrunkLog = (n * rawLog + model.shrink_k * globalLog) / (n + model.shrink_k);
    // The peer multiple is published rounded, then multiplied in its rounded form.
    const q = Math.pow(10, model.multiplier_decimals);
    const multiple = Math.max(model.min_peer_multiple, Math.round(Math.exp(shrunkLog) * q) / q);
    peers.push({ category, sample: n, raw_multiple: Math.exp(rawLog), multiple });
  }
  peers.sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return { peers, globalMultiple };
}

function peerFor(peers, globalMultiple, category: string | null): PeerEstimate {
  const key = category ?? 'Uncategorized';
  const found = peers.find((p) => p.category === key);
  if (found !== undefined) return found;
  // A category the snapshot prices with no tokened protocol leans on the whole market's median,
  // never on a floor: the market median is the best unbiassed estimate the record holds.
  return { category: key, sample: 0, raw_multiple: null, multiple: Math.max(MODEL.min_peer_multiple, globalMultiple) };
}

/** The three multipliers, the peer multiple and the implied value one protocol gets under `model`. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  peer: PeerEstimate,
  model: ModelConstants = MODEL,
): {
  implied: number;
  base: number;
  growthPct: number;
  growthMult: number;
  longevityMult: number;
  sizeMult: number;
  ageYears: number;
} {
  const q = Math.pow(10, model.multiplier_decimals);
  const qRound = (n: number): number => Math.round(n * q) / q;
  // Every multiplier is published rounded, then multiplied in its rounded form, so the dashboard's
  // live recomputation from the published values reproduces the board's number exactly.
  const peerQ = Math.max(model.min_peer_multiple, qRound(peer.multiple));
  const age = ageDays(asOf, p.listed_at);
  const ageYears = age === null ? model.unknown_age_years : Math.min(age / YEAR_DAYS, model.longevity_max_years);
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = qRound(1 + (growthPct / 100) * model.growth_weight);
  const longevityMult = qRound(1 + model.longevity_strength * (Math.min(ageYears, model.longevity_max_years) / model.longevity_max_years));
  const sizeMult = qRound(Math.min(model.size_max, Math.max(model.size_min, Math.pow(Math.max(p.tvl_usd, 1) / model.size_ref_tvl, model.size_exponent))));
  const base = Math.round(p.tvl_usd * peerQ);
  const implied = Math.max(1, Math.round(base * growthMult * longevityMult * sizeMult));
  return { implied, base, growthPct, growthMult, longevityMult, sizeMult, ageYears };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; peers: PeerEstimate[]; globalMultiple: number } {
  const { peers, globalMultiple } = peerTable(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, exactly as the snapshot names it.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: rankable pre-token protocols the watchlist left out, strongest TVL first, until
  // the board carries BOARD_ROWS rows. Never a replacement for a watchlist row: a chosen one stays.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, Math.max(0, BOARD_ROWS - chosen.size));
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const peer = peerFor(peers, globalMultiple, p.category);
    const v = impliedValue(p, snapshot.as_of, peer, model);
    return { p, peer, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const watch = new Set(snapshot.watchlist);
  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    on_watchlist: watch.has(s.p.slug),
    age_days: ageDays(snapshot.as_of, s.p.listed_at),
    implied_value_usd: s.implied,
    model: {
      peer_multiple: round4(s.peer.multiple),
      peer_sample: s.peer.sample,
      category_raw_multiple: s.peer.raw_multiple === null ? null : round4(s.peer.raw_multiple),
      base_value_usd: Math.round(s.base),
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      longevity_multiplier: round4(s.longevityMult),
      size_multiplier: round4(s.sizeMult),
      age_years: round4(s.ageYears),
    },
    farm_steps: farmSteps(s.p, s.ageYears),
  }));
  return { board, peers, globalMultiple };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

// ---------------------------------------------------------------- the farm plans

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_000_000_000) return 500;
  if (p.tvl_usd >= 500_000_000) return 300;
  if (p.tvl_usd >= 100_000_000) return 200;
  if (p.tvl_usd >= 25_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: the younger the protocol, the longer the window. */
function holdDaysFor(ageYears: number): number {
  if (ageYears < 0.25) return 90;
  if (ageYears < 0.75) return 60;
  if (ageYears < 1.5) return 45;
  return 30;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Whether getting there means a cross-chain bridge from Ethereum, and what to call the trip. */
function bridgeStep(p: SnapshotProtocol, capital: number): { text: string } | null {
  const chain = chainOf(p);
  const gas = capital >= 300 ? '$5-20' : '$1-8';
  if (/^Ethereum$/i.test(chain)) {
    return { text: `Fund a fresh wallet with ${fmtUsd(capital)} of USDC on Ethereum (~10 min to buy and withdraw, exchange fee only); the position lives on Ethereum itself.` };
  }
  return { text: `Bridge ${fmtUsd(capital)} of USDC from Ethereum to ${chain} using a major bridge, then move it into your farming wallet (~10-20 min, ${gas} in bridge and gas fees).` };
}

function fmtUsd(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

/** The category's primary action, in the words a farmer can follow. Names come from the row itself. */
function primaryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const name = p.name;
  const c = (p.category ?? '').toLowerCase();
  const gas = capital >= 300 ? '~$6-15 gas' : '~$2-6 gas';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('credit')) {
    return `Deposit ${fmtUsd(capital)} of USDC into ${name}'s main lending market on ${chain} (~5 min, ${gas}). Optional: borrow about ${fmtUsd(Math.round(capital / 2))} against it and repay within the hour (~10 min, ~$2-4 gas) to log a credit action, not just a balance.`;
  }
  if (c.includes('dex') || c.includes('swap')) {
    return `Swap ${fmtUsd(Math.round(capital / 2))} of ETH for USDC through ${name}'s largest pool on ${chain} (~2 min, ~$0.30 pool fee + gas), then provide both sides as LP in the same pool (~5 min, ${gas}).`;
  }
  if (c.includes('derivat') || c.includes('perpetual') || c.includes('basis') || c.includes('options')) {
    return `Deposit ${fmtUsd(capital)} of USDC as margin on ${name} (${chain}, ~5 min, ${gas}), open one small position at under 2x, and close it the same week so the account shows real use.`;
  }
  if (c.includes('yield') || c.includes('vault') || c.includes('curator') || c.includes('allocator')) {
    return `Deposit ${fmtUsd(capital)} of USDC into ${name}'s flagship vault on ${chain} and keep the receipt token (~5 min, ${gas}); vaults route to the strategies, so the deposit itself is the qualifying action.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake ${fmtUsd(capital)} of the chain's native asset through ${name} on ${chain} and keep the liquid receipt (~5 min, ${gas}); unstaking takes days, so size the position to what you can leave.`;
  }
  if (c.includes('rwa') || c.includes('tokeniz')) {
    return `Mint ${fmtUsd(capital)} of ${name}'s yield-bearing asset on ${chain} following its own mint flow, and hold the position (~15 min, ${gas}); check any KYC gate before you bridge.`;
  }
  if (c.includes('stable')) {
    return `Mint or swap into ${name}'s stable asset with ${fmtUsd(capital)} on ${chain} and hold both sides for a full cycle (~10 min, ${gas}).`;
  }
  if (c.includes('chain') || c.includes('infra')) {
    return `Bridge ${fmtUsd(capital)} onto ${chain} and route it through ${name}'s own apps: one swap, one transfer and one contract interaction in week one (~30 min total, ${gas}).`;
  }
  if (c.includes('launch') || c.includes('incubat')) {
    return `Participate once in ${name}'s live sale or launch module on ${chain} with ${fmtUsd(Math.round(capital / 4))} minimum-size entry, if a round is open (~10 min, ${gas}).`;
  }
  if (c.includes('bridge')) {
    return `Bridge ${fmtUsd(capital)} of USDC through ${name}'s own bridge (${chain} route) and leave the receipt where it lands (~10 min, ${gas}).`;
  }
  if (c.includes('insurance') || c.includes('cover')) {
    return `Buy ${fmtUsd(Math.round(capital / 4))} of active cover from ${name} on ${chain} and hold the policy a full period (~5 min, ${gas}).`;
  }
  if (c.includes('prediction') || c.includes('betting')) {
    return `Fund ${name} on ${chain} with ${fmtUsd(capital)} and place one position in its most liquid market, then one more next week (~5 min each, ${gas}).`;
  }
  if (c.includes('farm') || c.includes('liquid')) {
    return `Provide ${fmtUsd(capital)} of liquidity into ${name}'s main pool on ${chain} and keep the LP position open (~10 min, ${gas}).`;
  }
  return `Deposit ${fmtUsd(capital)} of USDC into ${name} on ${chain} and keep the position open (~5 min, ${gas}).`;
}

/**
 * A protocol's farm plan: seven steps, each an action with its cost and its time in the same sentence.
 * The plan is derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, ageYears: number): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(ageYears);
  const weekly = `about $2-4 of gas a week`;
  const steps = [
    { text: `Set up a fresh wallet that will hold only the funds you farm with ${p.name}, seed phrase stored offline, and never reuse a wallet that touched an exchange withdrawal. Cost: nothing but the setup. Time: ~10 minutes.` },
    bridgeStep(p, capital),
    { text: primaryAction(p, capital, chain) },
    { text: `Make one qualifying action every week while you farm ${p.name}: a small deposit top-up, a borrow-and-repay, a swap through it, or a vote if it has governance. Cost: ${weekly}. Time: ~10 minutes a week.` },
    { text: `Hold the position at least ${hold} days so the wallet is inside more than one likely snapshot window; ${p.name} has run about ${ageYears < 0.25 ? 'under 3 months' : ageYears < 1 ? 'under a year' : `${Math.round(ageYears)} year${ageYears < 1.5 ? '' : 's'}`} without a token, so the window could open any quarter. Cost: the capital stays deployed. Time: ${hold} days.` },
    { text: `Before you unwind, check ${p.name}'s own app for a points or rewards panel and claim only from links published inside the app itself; a real airdrop never asks you to pay a claim fee. Cost: no fee to look, never pay to claim. Time: ~10 minutes.` },
    { text: `Log the wallet address, every transaction hash and the dates in a simple sheet as you go, so you can prove the position's age and unwind it without guesswork. Cost: nothing but the log. Time: ~5 minutes.` },
  ].filter((s): s is { text: string } => s !== null);
  const out: string[] = [];
  for (const s of steps) {
    let t = s.text.trim();
    if (t.length > 600) t = `${t.slice(0, 596)}...`;
    if (t.length < 20) t = `${t} Keep the position open and check the protocol's own page.`;
    out.push(t);
  }
  return out;
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      symbol: p.symbol,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    on_watchlist: row.on_watchlist,
    implied_value_usd: row.implied_value_usd,
    model: row.model,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, peers, globalMultiple } = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !snapshot.watchlist.includes(r.slug)).length,
    live_size: live.length,
    tokened_size: snapshot.protocols.filter((p) => p.mcap_usd !== null).length,
    global_multiple: round4(globalMultiple),
    peers,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside the gate's 100 to 4,000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value over the cap`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

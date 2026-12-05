/**
 * Comfort pools, Pool Pressure and the Burn List. Pure functions: no framework, no I/O.
 *
 * comfort(player, champion) = recency-weighted games × (0.5 + shrunk win rate)
 *   - each game weighs 0.5^(age in days / 90), age measured from the data's as-of date
 *   - shrunk win rate = (wins + 2.5) / (games + 5): five phantom games at 50%
 *
 * Burn score for a champion we could pick now (k = games expected after this one, each game
 * a coin flip from the current score; 0 without hard Fearless):
 *   Now    = our most comfortable player's comfort on it, for this game
 *   Denies = Σ over opponents: how much their best-k comfort drops without it
 *   Costs  = Σ over us:        how much our best-k comfort drops without it
 *   Burn   = Now + Denies − COST_WEIGHT × Costs
 * "Best-k comfort" is the sum of a player's k most comfortable open champions (a fractional
 * k counts that share of the next one): under hard Fearless a player needs one champion per
 * remaining game, so losing a pillar of a shallow pool hurts and losing one of many barely
 * does. All three terms are in comfort units for the same games, so they compare directly.
 */

export const HALF_LIFE_DAYS = 90;
export const PRIOR_GAMES = 5;
export const COST_WEIGHT = 1;
export const POOL_TOP_N = 8;

const DAY_MS = 86_400_000;

export interface PlayerGameRow {
  playerId: string;
  championId: string;
  won: boolean;
  playedAt: string; // ISO timestamp, UTC
}

export interface PoolEntry {
  championId: string;
  games: number;
  wins: number;
  weightedGames: number;
  comfort: number;
  lastPlayed: string;
}

export function recencyWeight(playedAt: string, asOf: string, halfLifeDays = HALF_LIFE_DAYS): number {
  const age = (Date.parse(asOf) - Date.parse(playedAt)) / DAY_MS;
  if (!Number.isFinite(age)) return 0;
  return 0.5 ** (Math.max(0, age) / halfLifeDays);
}

export function shrunkWinRate(wins: number, games: number): number {
  return (wins + PRIOR_GAMES / 2) / (games + PRIOR_GAMES);
}

export function comfortOf(weightedGames: number, wins: number, games: number): number {
  if (games <= 0 || weightedGames <= 0) return 0;
  return weightedGames * (0.5 + shrunkWinRate(wins, games));
}

/** One player's pool, most comfortable first. */
export function buildPool(rows: readonly PlayerGameRow[], asOf: string): PoolEntry[] {
  const acc = new Map<string, { games: number; wins: number; weighted: number; last: string }>();
  for (const r of rows) {
    const e = acc.get(r.championId) ?? { games: 0, wins: 0, weighted: 0, last: "" };
    e.games += 1;
    e.wins += r.won ? 1 : 0;
    e.weighted += recencyWeight(r.playedAt, asOf);
    if (r.playedAt > e.last) e.last = r.playedAt;
    acc.set(r.championId, e);
  }
  return [...acc.entries()]
    .map(([championId, e]) => ({
      championId,
      games: e.games,
      wins: e.wins,
      weightedGames: e.weighted,
      comfort: comfortOf(e.weighted, e.wins, e.games),
      lastPlayed: e.last,
    }))
    .sort((a, b) => b.comfort - a.comfort || b.games - a.games || a.championId.localeCompare(b.championId));
}

export function buildPools(rows: readonly PlayerGameRow[], asOf: string): Map<string, PoolEntry[]> {
  const byPlayer = new Map<string, PlayerGameRow[]>();
  for (const r of rows) {
    const list = byPlayer.get(r.playerId) ?? [];
    list.push(r);
    byPlayer.set(r.playerId, list);
  }
  return new Map([...byPlayer.entries()].map(([pid, list]) => [pid, buildPool(list, asOf)]));
}

export interface Pressure {
  /** Share of the player's top-N comfort still pickable later in the series, 0..1. */
  pctLeft: number;
  open: PoolEntry[];
  gone: PoolEntry[];
}

export function poolPressure(
  pool: readonly PoolEntry[],
  unavailable: ReadonlySet<string>,
  topN = POOL_TOP_N,
): Pressure {
  const top = pool.filter((p) => p.comfort > 0).slice(0, topN);
  const total = top.reduce((s, p) => s + p.comfort, 0);
  const open = top.filter((p) => !unavailable.has(p.championId));
  const gone = top.filter((p) => unavailable.has(p.championId));
  const left = open.reduce((s, p) => s + p.comfort, 0);
  return { pctLeft: total > 0 ? left / total : 0, open, gone };
}

export interface BurnRow {
  championId: string;
  now: number;
  denies: number;
  costs: number;
  score: number;
  /** Our player with the most comfort on it. */
  ourPlayerId: string | null;
  ourGames: number;
  /** Opponent players who play it, with their games on it. */
  theirPlayers: { playerId: string; games: number }[];
}

function comfortIndex(pools: ReadonlyMap<string, readonly PoolEntry[]>): Map<string, { playerId: string; entry: PoolEntry }[]> {
  const index = new Map<string, { playerId: string; entry: PoolEntry }[]>();
  for (const [playerId, pool] of pools) {
    for (const entry of pool) {
      const list = index.get(entry.championId) ?? [];
      list.push({ playerId, entry });
      index.set(entry.championId, list);
    }
  }
  return index;
}

/**
 * Sum of a pool's best `slots` comfort values among open champions, skipping `without`.
 * The pool must be sorted most comfortable first (buildPool does that).
 */
export function bestComfort(
  pool: readonly PoolEntry[],
  open: ReadonlySet<string>,
  slots: number,
  without?: string,
): number {
  let total = 0;
  let left = slots;
  for (const e of pool) {
    if (left <= 0) break;
    if (e.comfort <= 0 || e.championId === without || !open.has(e.championId)) continue;
    const take = Math.min(1, left);
    total += take * e.comfort;
    left -= take;
  }
  return total;
}

/** How much a player's best-`slots` comfort drops if `championId` is gone. */
export function poolLoss(pool: readonly PoolEntry[], open: ReadonlySet<string>, slots: number, championId: string): number {
  if (slots <= 0) return 0;
  return bestComfort(pool, open, slots) - bestComfort(pool, open, slots, championId);
}

export function burnList(opts: {
  ourPools: ReadonlyMap<string, readonly PoolEntry[]>;
  theirPools: ReadonlyMap<string, readonly PoolEntry[]>;
  /** Champions we could pick right now. */
  available: ReadonlySet<string>;
  /** Champions still pickable in later games (defaults to `available`). */
  futureOpen?: ReadonlySet<string>;
  /** Games expected after this one (PlanningContext.expectedFutureGames). */
  futureGames: number;
  costWeight?: number;
  nameOf?: (championId: string) => string;
  limit?: number;
}): BurnRow[] {
  const costWeight = opts.costWeight ?? COST_WEIGHT;
  const nameOf = opts.nameOf ?? ((id: string) => id);
  const ours = comfortIndex(opts.ourPools);
  const theirs = comfortIndex(opts.theirPools);
  const futureOpen = opts.futureOpen ?? opts.available;
  const k = Math.max(0, opts.futureGames);
  const rows: BurnRow[] = [];
  for (const championId of opts.available) {
    const mine = ours.get(championId) ?? [];
    if (mine.length === 0) continue; // we only burn what we can actually play
    const best = mine.reduce((a, b) => (b.entry.comfort > a.entry.comfort ? b : a));
    const now = best.entry.comfort;
    const opp = theirs.get(championId) ?? [];
    let denies = 0;
    let costs = 0;
    for (const pool of opts.theirPools.values()) denies += poolLoss(pool, futureOpen, k, championId);
    for (const pool of opts.ourPools.values()) costs += poolLoss(pool, futureOpen, k, championId);
    const scoreValue = now + denies - costWeight * costs;
    if (!Number.isFinite(scoreValue)) continue;
    rows.push({
      championId,
      now,
      denies,
      costs,
      score: scoreValue,
      ourPlayerId: best.playerId,
      ourGames: best.entry.games,
      theirPlayers: opp
        .map((m) => ({ playerId: m.playerId, games: m.entry.games }))
        .sort((a, b) => b.games - a.games),
    });
  }
  rows.sort((a, b) => b.score - a.score || nameOf(a.championId).localeCompare(nameOf(b.championId)));
  return opts.limit ? rows.slice(0, opts.limit) : rows;
}

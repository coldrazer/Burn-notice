/**
 * Comfort pools, Pool Pressure and the Burn List. Pure functions: no framework, no I/O.
 *
 * comfort(player, champion) = recency-weighted games × (0.5 + shrunk win rate)
 *   - each game weighs 0.5^(age in days / 90), age measured from the data's as-of date
 *   - shrunk win rate = (wins + 2.5) / (games + 5): five phantom games at 50%
 *
 * Burn score for a champion we could pick now:
 *   Now    = our most comfortable player's comfort on it
 *   Denies = opponents' total comfort on it × games left after this one
 *   Costs  = our total comfort on it × games left after this one
 *   Burn   = Now + Denies − COST_WEIGHT × Costs
 * Under hard Fearless a pick removes the champion for both teams for the rest of the
 * series, so a pick we like that the opponent loves scores highest.
 */

export const HALF_LIFE_DAYS = 90;
export const PRIOR_GAMES = 5;
export const COST_WEIGHT = 0.5;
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

export function burnList(opts: {
  ourPools: ReadonlyMap<string, readonly PoolEntry[]>;
  theirPools: ReadonlyMap<string, readonly PoolEntry[]>;
  /** Champions we could pick right now. */
  available: ReadonlySet<string>;
  gamesLeft: number;
  costWeight?: number;
  nameOf?: (championId: string) => string;
  limit?: number;
}): BurnRow[] {
  const costWeight = opts.costWeight ?? COST_WEIGHT;
  const nameOf = opts.nameOf ?? ((id: string) => id);
  const ours = comfortIndex(opts.ourPools);
  const theirs = comfortIndex(opts.theirPools);
  const rows: BurnRow[] = [];
  for (const championId of opts.available) {
    const mine = ours.get(championId) ?? [];
    if (mine.length === 0) continue; // we only burn what we can actually play
    const best = mine.reduce((a, b) => (b.entry.comfort > a.entry.comfort ? b : a));
    const now = best.entry.comfort;
    const ourTotal = mine.reduce((s, m) => s + m.entry.comfort, 0);
    const opp = theirs.get(championId) ?? [];
    const theirTotal = opp.reduce((s, m) => s + m.entry.comfort, 0);
    const denies = theirTotal * opts.gamesLeft;
    const costs = ourTotal * opts.gamesLeft;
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

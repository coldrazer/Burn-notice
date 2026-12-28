/**
 * make backtest: does the comfort model know what players will pick?
 *
 * For every player-game with at least 10 earlier games on record, rank the champions still open
 * to that player using only games played before the series began, then look at what they really
 * picked. "Open" removes this game's bans and the champions Fearless locked in earlier games of
 * the series, the same for every method. Four rankings are compared:
 *
 *   comfort      the app's own buildPool (recency-weighted games × shrunk win rate)
 *   most played  the player's champions by plain game count
 *   last played  the player's champions by how recently they played them
 *   role meta    the champions most picked in the player's usual role by everyone, last 90 days
 *   blend        comfort and role meta, each scaled to its own top value, added with equal
 *                weight (not tuned, and not in the app: it shows what adding the meta would buy)
 *
 * The usual role comes from the player's earlier games, never from the game being predicted:
 * roles are inferred from champions, so using that game's role would leak the answer.
 *
 * Prints a table and, with --json FILE, writes the aggregate numbers (no names, no rows).
 */

import fs from "node:fs";
import { type PlayerGameRow, type PoolEntry, buildPool } from "../src/domain/scoring";
import { gridDb } from "../src/server/db";
import { buildInfo } from "../src/server/gridQueries";

const MIN_HISTORY = 10;
const META_DAYS = 90;
const TOPS = [1, 3, 5] as const;
const METHODS = ["comfort", "most played", "last played", "role meta", "blend"] as const;
type Method = (typeof METHODS)[number];

interface Row extends PlayerGameRow {
  gameId: string;
  seriesId: string;
  gameNumber: number;
  role: string;
}

const db = gridDb();
const rows = (
  db
    .prepare(
      `SELECT pg.player_id AS playerId, pg.champion_id AS championId, pg.won AS won, pg.role AS role,
              g.id AS gameId, g.series_id AS seriesId, g.game_number AS gameNumber, g.started_at AS playedAt
       FROM player_game pg JOIN game g ON g.id = pg.game_id
       WHERE g.finished = 1 AND g.started_at IS NOT NULL AND pg.champion_id IS NOT NULL AND pg.role != 'sub'
       ORDER BY g.started_at, g.id`,
    )
    .all() as (Omit<Row, "won"> & { won: number })[]
).map((r) => ({ ...r, won: r.won === 1 }));

const seriesStart = new Map<string, string>();
for (const r of rows) {
  const s = seriesStart.get(r.seriesId);
  if (!s || r.playedAt < s) seriesStart.set(r.seriesId, r.playedAt);
}
const bans = new Map<string, Set<string>>();
const picks = new Map<string, { gameNumber: number; championId: string }[]>();
for (const a of db
  .prepare(
    `SELECT d.game_id AS gameId, g.series_id AS seriesId, g.game_number AS gameNumber, d.kind, d.champion_id AS championId
     FROM draft_action d JOIN game g ON g.id = d.game_id`,
  )
  .all() as { gameId: string; seriesId: string; gameNumber: number; kind: string; championId: string }[]) {
  if (a.kind === "ban") bans.set(a.gameId, (bans.get(a.gameId) ?? new Set()).add(a.championId));
  else picks.set(a.seriesId, [...(picks.get(a.seriesId) ?? []), a]);
}

const byPlayer = new Map<string, Row[]>();
const byRole = new Map<string, Row[]>();
for (const r of rows) {
  byPlayer.set(r.playerId, [...(byPlayer.get(r.playerId) ?? []), r]);
  byRole.set(r.role, [...(byRole.get(r.role) ?? []), r]);
}

const metaCache = new Map<string, [string, number][]>();
function roleMeta(role: string, before: string): [string, number][] {
  const key = `${role}|${before}`;
  const hit = metaCache.get(key);
  if (hit) return hit;
  const from = new Date(Date.parse(before) - META_DAYS * 86_400_000).toISOString();
  const count = new Map<string, number>();
  for (const r of byRole.get(role) ?? []) {
    if (r.playedAt >= from && r.playedAt < before) count.set(r.championId, (count.get(r.championId) ?? 0) + 1);
  }
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  metaCache.set(key, ranked);
  return ranked;
}

function usualRole(history: readonly Row[]): string {
  const count = new Map<string, number>();
  for (const h of history) count.set(h.role, (count.get(h.role) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** Add two rankings after scaling each to its own best open champion. */
function blend(pool: readonly PoolEntry[], meta: readonly [string, number][]): string[] {
  const score = new Map<string, number>();
  const topComfort = Math.max(...pool.map((e) => e.comfort), Number.EPSILON);
  const topMeta = Math.max(...meta.map(([, n]) => n), Number.EPSILON);
  for (const e of pool) score.set(e.championId, e.comfort / topComfort);
  for (const [c, n] of meta) score.set(c, (score.get(c) ?? 0) + n / topMeta);
  return [...score.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
}

const orders: Record<Exclude<Method, "role meta" | "blend">, (a: PoolEntry, b: PoolEntry) => number> = {
  comfort: (a, b) => b.comfort - a.comfort,
  "most played": (a, b) => b.games - a.games || a.championId.localeCompare(b.championId),
  "last played": (a, b) => b.lastPlayed.localeCompare(a.lastPlayed) || a.championId.localeCompare(b.championId),
};

const stage = (n: number) => (n === 1 ? "game 1" : n === 2 ? "game 2" : "games 3-5");
const blank = () => ({ n: 0, hits: Object.fromEntries(METHODS.map((m) => [m, [0, 0, 0]])) as Record<Method, number[]> });
const total = blank();
const stages = new Map<string, ReturnType<typeof blank>>();

for (const r of rows) {
  const before = seriesStart.get(r.seriesId) ?? r.playedAt;
  const history = (byPlayer.get(r.playerId) ?? []).filter((h) => h.playedAt < before);
  if (history.length < MIN_HISTORY) continue;
  const gone = new Set(bans.get(r.gameId));
  for (const p of picks.get(r.seriesId) ?? []) if (p.gameNumber < r.gameNumber) gone.add(p.championId);
  const pool = buildPool(history, before).filter((e) => !gone.has(e.championId));
  const meta = roleMeta(usualRole(history), before).filter(([c]) => !gone.has(c));
  const bucket = stages.get(stage(r.gameNumber)) ?? blank();
  stages.set(stage(r.gameNumber), bucket);
  total.n += 1;
  bucket.n += 1;
  for (const m of METHODS) {
    const ranked =
      m === "role meta"
        ? meta.map(([c]) => c)
        : m === "blend"
          ? blend(pool, meta)
          : [...pool].sort(orders[m]).map((e) => e.championId);
    const place = ranked.indexOf(r.championId);
    TOPS.forEach((k, i) => {
      if (place < 0 || place >= k) return;
      for (const b of [total, bucket]) b.hits[m][i] = (b.hits[m][i] ?? 0) + 1;
    });
  }
}

const rates = (b: ReturnType<typeof blank>) =>
  Object.fromEntries(METHODS.map((m) => [m, Object.fromEntries(TOPS.map((k, i) => [`top${k}`, Number(((b.hits[m][i] ?? 0) / b.n).toFixed(6))]))]));
const result = {
  synthetic: buildInfo(db).synthetic === "1",
  playerGames: total.n,
  minHistory: MIN_HISTORY,
  overall: rates(total),
  byStage: Object.fromEntries([...stages.entries()].sort().map(([k, b]) => [k, { playerGames: b.n, ...rates(b) }])),
};

const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);
console.log(`Backtest on ${total.n} player-games (each with ${MIN_HISTORY}+ earlier games)${result.synthetic ? ", synthetic data" : ""}`);
console.log(`${"".padEnd(13)}${TOPS.map((k) => `top ${k}`.padStart(8)).join("")}`);
for (const m of METHODS) console.log(`${m.padEnd(13)}${TOPS.map((_, i) => ` ${pct((total.hits[m][i] ?? 0) / total.n)}`).join("")}`);
for (const [k, b] of [...stages.entries()].sort()) {
  console.log(`${k}: n=${b.n}, top 3: ${METHODS.map((m) => `${m} ${pct((b.hits[m][1] ?? 0) / b.n).trim()}`).join(", ")}`);
}
const at = process.argv.indexOf("--json");
if (at > 0 && process.argv[at + 1]) fs.writeFileSync(process.argv[at + 1] ?? "", `${JSON.stringify(result, null, 2)}\n`);

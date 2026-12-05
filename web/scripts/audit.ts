/**
 * make audit: recompute what the coach sees by an independent route and compare.
 *
 *   1. Scout panel, for 3 seeded-random opponents: games, top-5 ban counts, first-pick rate
 *      and the games 1-2 vs 3-5 ban split, straight from SQL vs web/src/domain/scout.ts.
 *   2. The Burn List top row: every player's whole pool recomputed in SQL (recency weights
 *      from SQLite's own julianday arithmetic), the best-k pool loss recomputed here without
 *      the app's helpers, and the expected games checked against the closed form (a Bo5
 *      from 0–0 lasts 4.125 games on average, so 3.125 follow game 1).
 *
 * Usage: npm run audit [-- --seed 7]
 */

import path from "node:path";
import Database from "better-sqlite3";
import { summarize } from "../src/domain/scout";
import { expectedGamesAfterNext } from "../src/domain/fearless";
import { buildPools, burnList, comfortOf } from "../src/domain/scoring";
import { currentRoster, playerGameRows, scoutData } from "../src/server/gridQueries";

const repoRoot = path.resolve(process.cwd(), "..");
const dataDir = path.resolve(repoRoot, process.env.BURN_DATA_DIR || ".data");
const ourTeamId = process.env.OUR_TEAM_ID || "47351";
const seedArg = process.argv.indexOf("--seed");
let seed = seedArg > 0 ? Number(process.argv[seedArg + 1]) : 2026;

let db: Database.Database;
try {
  db = new Database(path.join(dataDir, "grid.sqlite"), { readonly: true, fileMustExist: true });
} catch {
  console.error("audit: grid.sqlite not found. Run `make ingest` first.");
  process.exit(2);
}

const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};
const failures: string[] = [];
const check = (label: string, ours: unknown, theirs: unknown) => {
  const ok = JSON.stringify(ours) === JSON.stringify(theirs);
  if (!ok) failures.push(`${label}: app=${JSON.stringify(ours)} sql=${JSON.stringify(theirs)}`);
  return ok ? "ok" : "MISMATCH";
};
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const name = (id: string) => (db.prepare("SELECT name FROM champion WHERE id = ?").get(id) as { name: string }).name;

// ---------- 1. Scout panel ----------
const candidates = db
  .prepare(
    `SELECT t.id, t.name, COUNT(*) AS n FROM team t JOIN game g ON t.id IN (g.blue_team_id, g.red_team_id)
     WHERE g.finished = 1 AND t.id != ? GROUP BY t.id HAVING n >= 30 ORDER BY t.id`,
  )
  .all(ourTeamId) as { id: string; name: string; n: number }[];
const picked = new Set<number>();
while (picked.size < Math.min(3, candidates.length)) picked.add(Math.floor(rand() * candidates.length));

console.log(`audit (seed ${seedArg > 0 ? process.argv[seedArg + 1] : 2026})`);
for (const i of picked) {
  const team = candidates[i];
  if (!team) continue;
  const { games, actions } = scoutData(db, team.id);
  const s = summarize(games, actions);
  const T = { team: team.id };
  const sqlGames = (db.prepare(`SELECT COUNT(*) c FROM game WHERE finished = 1 AND @team IN (blue_team_id, red_team_id)`).get(T) as { c: number }).c;
  const banCounts = new Map(
    (
      db
        .prepare(
          `SELECT d.champion_id id, COUNT(*) c FROM draft_action d JOIN game g ON g.id = d.game_id
           WHERE g.finished = 1 AND d.kind = 'ban' AND d.team_id = @team GROUP BY d.champion_id`,
        )
        .all(T) as { id: string; c: number }[]
    ).map((r) => [r.id, r.c]),
  );
  const sqlTop5 = [...banCounts.values()].sort((a, b) => b - a).slice(0, 5);
  const fp = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM game WHERE finished = 1 AND first_pick_team_id = @team) AS fpGames,
              (SELECT COUNT(*) FROM draft_action d JOIN game g ON g.id = d.game_id
                 WHERE g.finished = 1 AND g.first_pick_team_id = @team AND d.team_id = @team AND d.kind = 'pick'
                   AND d.seq = (SELECT MIN(x.seq) FROM draft_action x WHERE x.game_id = g.id AND x.kind = 'pick')) AS fpPicks`,
    )
    .get(T) as { fpGames: number; fpPicks: number };
  const top = s.bansBy[0];
  const split = top
    ? (db
        .prepare(
          `SELECT SUM(g.game_number < 3) early, SUM(g.game_number >= 3) late FROM draft_action d JOIN game g ON g.id = d.game_id
           WHERE g.finished = 1 AND d.kind = 'ban' AND d.team_id = @team AND d.champion_id = @champ`,
        )
        .get({ ...T, champ: top.championId }) as { early: number; late: number })
    : { early: 0, late: 0 };
  const earlyGames = (db.prepare(`SELECT COUNT(*) c FROM game WHERE finished = 1 AND game_number < 3 AND @team IN (blue_team_id, red_team_id)`).get(T) as { c: number }).c;

  console.log(`\n  ${team.name} (${team.id})`);
  console.log(`    games                      ${s.games} vs ${sqlGames}  ${check(`${team.name} games`, s.games, sqlGames)}`);
  console.log(`    top-5 ban counts           ${s.bansBy.slice(0, 5).map((b) => b.all.hits).join(",")} vs ${sqlTop5.join(",")}  ${check(`${team.name} top5`, s.bansBy.slice(0, 5).map((b) => b.all.hits), sqlTop5)}`);
  for (const b of s.bansBy.slice(0, 5)) check(`${team.name} ban ${name(b.championId)}`, b.all.hits, banCounts.get(b.championId) ?? 0);
  // The panel lists the top 5 first picks; check each one's count, and the first-pick games.
  const fpCounts = new Map(
    (
      db
        .prepare(
          `SELECT d.champion_id id, COUNT(*) c FROM draft_action d JOIN game g ON g.id = d.game_id
           WHERE g.finished = 1 AND g.first_pick_team_id = @team AND d.team_id = @team AND d.kind = 'pick'
             AND d.seq = (SELECT MIN(x.seq) FROM draft_action x WHERE x.game_id = g.id AND x.kind = 'pick')
           GROUP BY d.champion_id`,
        )
        .all(T) as { id: string; c: number }[]
    ).map((r) => [r.id, r.c]),
  );
  const appFp = s.firstPicks.map((p) => p.rate.hits);
  const sqlFp = s.firstPicks.map((p) => fpCounts.get(p.championId) ?? 0);
  const sqlFpTop = [...fpCounts.values()].sort((a, b) => b - a).slice(0, 5);
  console.log(
    `    first-pick games           ${s.firstPickGames} vs ${fp.fpGames} (${fp.fpPicks} first picks)  ${check(`${team.name} first-pick games`, [s.firstPickGames, s.firstPickGames], [fp.fpGames, fp.fpPicks])}`,
  );
  console.log(`    top-5 first picks          ${appFp.join(",")} vs ${sqlFp.join(",")} (SQL top 5: ${sqlFpTop.join(",")})  ${check(`${team.name} first picks`, [appFp, appFp], [sqlFp, sqlFpTop])}`);
  if (top) {
    console.log(
      `    ${name(top.championId).padEnd(12)} G1-2 vs G3-5     ${top.early.hits}/${top.early.of} ${top.late.hits}/${top.late.of} vs ${split.early}/${earlyGames} ${split.late}/${sqlGames - earlyGames}  ${check(`${team.name} split`, [top.early.hits, top.early.of, top.late.hits, top.late.of], [split.early, earlyGames, split.late, sqlGames - earlyGames])}`,
    );
  }
}

// ---------- 2. One Burn List row ----------
const firstTeam = candidates[[...picked][0] ?? 0];
if (firstTeam) {
  const asOf = (db.prepare("SELECT value FROM build_info WHERE key = 'data_as_of'").get() as { value: string }).value;
  const ours = currentRoster(db, ourTeamId);
  const theirs = currentRoster(db, firstTeam.id);
  const pools = buildPools(playerGameRows(db, [...ours, ...theirs].map((p) => p.playerId)), asOf);
  const sub = (roster: typeof ours) => new Map(roster.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
  const all = new Set((db.prepare("SELECT id FROM champion").all() as { id: string }[]).map((r) => r.id));
  const k = expectedGamesAfterNext(5, 0, 0);
  if (!close(k, 3.125)) failures.push(`expected games after game 1 of a Bo5: app ${k}, closed form 3.125`);
  const [row] = burnList({ ourPools: sub(ours), theirPools: sub(theirs), available: all, futureGames: k, limit: 1 });
  if (row) {
    // Whole pools straight from SQL: comfort per (player, champion).
    const sqlPool = (playerId: string) =>
      (
        db
          .prepare(
            `SELECT pg.champion_id AS champ,
                    SUM(pow(0.5, MAX(0, julianday(@asOf) - julianday(g.started_at)) / 90.0)) AS w,
                    COUNT(*) AS games, SUM(pg.won) AS wins
             FROM player_game pg JOIN game g ON g.id = pg.game_id
             WHERE g.finished = 1 AND g.started_at IS NOT NULL AND pg.champion_id IS NOT NULL
               AND pg.player_id = @playerId
             GROUP BY pg.champion_id`,
          )
          .all({ asOf, playerId }) as { champ: string; w: number; games: number; wins: number }[]
      ).map((r) => ({ champ: r.champ, comfort: comfortOf(r.w, r.wins, r.games) }));
    // Best-k comfort, written out independently of scoring.ts.
    const best = (pool: { champ: string; comfort: number }[], without: string | null) => {
      const values = pool
        .filter((e) => e.champ !== without && e.comfort > 0)
        .map((e) => e.comfort)
        .sort((a, b) => b - a);
      const whole = Math.floor(k);
      return values.slice(0, whole).reduce((a, b) => a + b, 0) + (k - whole) * (values[whole] ?? 0);
    };
    const loss = (playerIds: string[]) =>
      playerIds.reduce((sum, pid) => {
        const pool = sqlPool(pid);
        return sum + best(pool, null) - best(pool, row.championId);
      }, 0);
    const now = Math.max(0, ...ours.map((p) => sqlPool(p.playerId).find((e) => e.champ === row.championId)?.comfort ?? 0));
    const denies = loss(theirs.map((p) => p.playerId));
    const costs = loss(ours.map((p) => p.playerId));
    const ok = close(row.now, now) && close(row.denies, denies) && close(row.costs, costs);
    if (!ok) failures.push(`burn row ${name(row.championId)}: app ${row.now}/${row.denies}/${row.costs} sql ${now}/${denies}/${costs}`);
    console.log(`\n  Burn List top row vs ${firstTeam.name}, game 1 of a Bo5 (${k} games expected after it): ${name(row.championId)}`);
    console.log(`    Now ${row.now.toFixed(4)} vs ${now.toFixed(4)} · Denies ${row.denies.toFixed(4)} vs ${denies.toFixed(4)} · Costs ${row.costs.toFixed(4)} vs ${costs.toFixed(4)}  ${ok ? "ok" : "MISMATCH"}`);
  }
}

console.log(failures.length ? `\nResult: ${failures.length} MISMATCH\n${failures.join("\n")}` : "\nResult: OK (app numbers match SQL)");
process.exit(failures.length ? 1 : 0);

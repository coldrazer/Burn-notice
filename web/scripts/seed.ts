/**
 * make seed: three realistic scenarios against real opponents, built from grid.sqlite.
 * Re-running replaces the previous seeds (names start with "Seed ·"); nothing else is touched.
 *
 *   1. Replay of Cloud9 Kia's longest 2026 series (a full Bo5).
 *   2. Replay of Cloud9 Kia's most recent multi-game series.
 *   3. A fresh Bo5 vs the most frequent 2026 opponent, game 1 drafted 10 steps: bans from
 *      each side's real tendencies, picks from the Burn List and the opponent's comfort.
 */

import { currentGame, expectedGamesAfterNext, lockAction, nextStep } from "../src/domain/fearless";
import { summarize } from "../src/domain/scout";
import { buildPools, burnList } from "../src/domain/scoring";
import { gridDb, knownChampions } from "../src/server/db";
import { env } from "../src/server/env";
import { buildInfo, currentRoster, playerGameRows, replaySeries, scoutData, team } from "../src/server/gridQueries";
import { createFromRecorded, createScenario, deleteScenario, getScenario, listScenarios, lockChampion } from "../src/server/scenarios";

const PREFIX = "Seed · ";
const grid = gridDb();
const us = env().ourTeamId;
const usName = team(grid, us)?.name ?? us;

for (let page = listScenarios({ limit: 200 }); ; ) {
  for (const s of page.items) if (s.name.startsWith(PREFIX)) deleteScenario(s.id);
  if (!page.nextCursor) break;
  page = listScenarios({ limit: 200, cursor: page.nextCursor });
}

const seriesRows = grid
  .prepare(
    `SELECT s.id, COUNT(g.id) n, s.scheduled_start start,
            CASE WHEN s.team1_id = @us THEN s.team2_id ELSE s.team1_id END opp
     FROM series s JOIN game g ON g.series_id = s.id
     WHERE @us IN (s.team1_id, s.team2_id) AND s.event LIKE '%2026%'
       AND NOT EXISTS (SELECT 1 FROM game x WHERE x.series_id = s.id
                       AND (SELECT COUNT(*) FROM draft_action d WHERE d.game_id = x.id) <> 20)
     GROUP BY s.id HAVING n > 1`,
  )
  .all({ us }) as { id: string; n: number; start: string; opp: string }[];
if (seriesRows.length === 0) {
  console.error(`seed: no complete multi-game 2026 series for team ${us}`);
  process.exit(1);
}
const longest = [...seriesRows].sort((a, b) => b.n - a.n || b.start.localeCompare(a.start))[0];
const recent = [...seriesRows].sort((a, b) => b.start.localeCompare(a.start)).find((s) => s.id !== longest?.id) ?? longest;

const made: string[] = [];
for (const [label, row] of [["longest", longest], ["latest", recent]] as const) {
  if (!row) continue;
  const rec = replaySeries(grid, row.id);
  if (!rec) continue;
  const oppName = team(grid, row.opp)?.name ?? row.opp;
  const view = createFromRecorded({
    name: `${PREFIX}${usName} vs ${oppName}, ${rec.event} (${label}, replay)`,
    ourTeamId: us,
    oppTeamId: row.opp,
    sourceSeriesId: rec.id,
    bestOf: rec.bestOf,
    games: rec.games,
  });
  made.push(`${view.meta.name}: ${view.series.games.length} games`);
}

// 3. Fresh Bo5 against the most frequent 2026 opponent.
const oppCounts = new Map<string, number>();
for (const s of seriesRows) oppCounts.set(s.opp, (oppCounts.get(s.opp) ?? 0) + 1);
const opp = [...oppCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? longest?.opp ?? "";
const oppName = team(grid, opp)?.name ?? opp;
let view = createScenario({
  name: `${PREFIX}Playoff prep: ${usName} vs ${oppName}`,
  ourTeamId: us,
  oppTeamId: opp,
  bestOf: 5,
  fearlessMode: "hard",
  ourSide: "blue",
  firstPick: "us",
});
const asOf = buildInfo(grid).data_as_of ?? "";
const ours = currentRoster(grid, us);
const theirs = currentRoster(grid, opp);
const pools = buildPools(playerGameRows(grid, [...ours, ...theirs].map((p) => p.playerId)), asOf);
const sub = (r: typeof ours) => new Map(r.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
const oppScout = scoutData(grid, opp);
const theirBans = summarize(oppScout.games, oppScout.actions).bansBy.map((b) => b.championId);
const theirComfort = [...sub(theirs).values()].flat().sort((a, b) => b.comfort - a.comfort).map((e) => e.championId);
const known = knownChampions();

for (let i = 0; i < 10; i += 1) {
  const game = currentGame(view.series);
  const step = nextStep(game);
  if (!step) break;
  const free = (c: string) => {
    try {
      lockAction(view.series, c, known);
      return true;
    } catch {
      return false;
    }
  };
  let choice: string | undefined;
  if (step.team === "them" && step.kind === "ban") choice = theirBans.find(free);
  if (step.team === "us" && step.kind === "ban") choice = theirComfort.find(free);
  if (step.team === "them" && step.kind === "pick") choice = theirComfort.find(free);
  if (step.team === "us" && step.kind === "pick") {
    const avail = new Set([...known].filter(free));
    choice = burnList({ ourPools: sub(ours), theirPools: sub(theirs), available: avail, futureGames: expectedGamesAfterNext(5, 0, 0), limit: 1 })[0]?.championId;
  }
  choice ??= [...known].find(free);
  if (!choice) break;
  view = lockChampion(view.meta.id, { gameNumber: game.gameNumber, seq: step.seq, championId: choice }, known);
}
made.push(`${view.meta.name}: game 1 at step ${currentGame(view.series).actions.length + 1} of 20`);

for (const line of made) console.log(`seeded ${line}`);
console.log(`app.sqlite: ${env().appDb}`);
const check = getScenario(view.meta.id);
process.exit(check ? 0 : 1);

/**
 * Draft some steps of the current game the way each side plausibly would: bans aim at the
 * other side's comfort (or repeat the opponent's own ban habits), our picks come from the
 * Burn List, their picks from their comfort. Shared by `make seed` and `make docs-screenshots`.
 */

import { currentGame, lockAction, nextStep, planningContext } from "../../src/domain/fearless";
import { summarize } from "../../src/domain/scout";
import { buildPools, burnList } from "../../src/domain/scoring";
import { gridDb, knownChampions } from "../../src/server/db";
import { buildInfo, currentRoster, playerGameRows, scoutData } from "../../src/server/gridQueries";
import { type ScenarioView, lockChampion } from "../../src/server/scenarios";

export function autoDraft(start: ScenarioView, steps: number): ScenarioView {
  let view = start;
  const grid = gridDb();
  const ours = currentRoster(grid, view.meta.ourTeamId);
  const theirs = currentRoster(grid, view.meta.oppTeamId);
  const asOf = buildInfo(grid).data_as_of ?? "";
  const pools = buildPools(playerGameRows(grid, [...ours, ...theirs].map((p) => p.playerId)), asOf);
  const sub = (r: typeof ours) => new Map(r.map((p) => [p.playerId, pools.get(p.playerId) ?? []]));
  const ourPools = sub(ours);
  const theirPools = sub(theirs);
  const scout = scoutData(grid, view.meta.oppTeamId);
  const theirBans = summarize(scout.games, scout.actions).bansBy.map((b) => b.championId);
  const theirComfort = [...theirPools.values()].flat().sort((a, b) => b.comfort - a.comfort).map((e) => e.championId);
  const known = knownChampions();

  for (let i = 0; i < steps; i += 1) {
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
      choice = burnList({
        ourPools,
        theirPools,
        available: new Set([...known].filter(free)),
        futureGames: planningContext(view.series)?.expectedFutureGames ?? 0,
        limit: 1,
      })[0]?.championId;
    }
    choice ??= [...known].find(free);
    if (!choice) break;
    view = lockChampion(view.meta.id, { gameNumber: game.gameNumber, seq: step.seq, championId: choice }, known);
  }
  return view;
}

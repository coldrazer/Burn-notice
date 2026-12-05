/**
 * Scenario store. Every change re-runs the Fearless engine inside the write transaction,
 * so the database can never hold a draft the rules forbid, whatever the UI does.
 */

import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  type BestOf,
  type FearlessMode,
  type SeriesState,
  type UndoExpectation,
  type Side,
  type Who,
  currentGame,
  lockAction,
  newSeries,
  nextStep,
  setWinner,
  startNextGame,
  undo,
  sameUndoState,
  undoExpectation,
} from "@/domain/fearless";
import { type RecordedGame, type ReplayProblem, replayRecorded } from "@/domain/replay";
import { type AppOrm, appDb } from "./db";
import { scenario, scenarioAction, scenarioGame } from "./schema";

export class NotFoundError extends Error {
  constructor(message = "Scenario not found.") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export class ReplayError extends Error {
  constructor(public readonly problems: ReplayProblem[]) {
    super(problems[0]?.message ?? "This series can't be replayed.");
    this.name = "ReplayError";
  }
}

export interface ScenarioMeta {
  id: string;
  name: string;
  ourTeamId: string;
  oppTeamId: string;
  bestOf: BestOf;
  fearlessMode: FearlessMode;
  sourceSeriesId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioView {
  meta: ScenarioMeta;
  series: SeriesState;
}

export interface ScenarioListItem extends ScenarioMeta {
  games: number;
  usWins: number;
  themWins: number;
}

type Tx = Parameters<Parameters<AppOrm["transaction"]>[0]>[0];
type Reader = AppOrm | Tx;

const now = () => new Date().toISOString();

function load(db: Reader, id: string): ScenarioView | null {
  const meta = db.select().from(scenario).where(eq(scenario.id, id)).get();
  if (!meta) return null;
  const games = db
    .select()
    .from(scenarioGame)
    .where(eq(scenarioGame.scenarioId, id))
    .orderBy(asc(scenarioGame.gameNumber))
    .all();
  const actions = db
    .select()
    .from(scenarioAction)
    .where(eq(scenarioAction.scenarioId, id))
    .orderBy(asc(scenarioAction.seq))
    .all();
  return {
    meta: { ...meta, bestOf: meta.bestOf as BestOf },
    series: {
      bestOf: meta.bestOf as BestOf,
      fearless: meta.fearlessMode,
      games: games.map((g) => ({
        gameNumber: g.gameNumber,
        ourSide: g.ourSide,
        firstPick: g.firstPick,
        winner: g.winner,
        actions: actions
          .filter((a) => a.scenarioGameId === g.id)
          .map((a) => ({ seq: a.seq, kind: a.kind, team: a.team, championId: a.championId })),
      })),
    },
  };
}

function mustLoad(db: Reader, id: string): ScenarioView {
  const view = load(db, id);
  if (!view) throw new NotFoundError();
  return view;
}

function gameRowId(db: Reader, scenarioId: string, gameNumber: number): number {
  const row = db
    .select({ id: scenarioGame.id })
    .from(scenarioGame)
    .where(and(eq(scenarioGame.scenarioId, scenarioId), eq(scenarioGame.gameNumber, gameNumber)))
    .get();
  if (!row) throw new NotFoundError(`Game ${gameNumber} not found.`);
  return row.id;
}

function touch(db: Reader, id: string): void {
  db.update(scenario).set({ updatedAt: now() }).where(eq(scenario.id, id)).run();
}

function expectCurrentGame(series: SeriesState, gameNumber: number): void {
  const game = currentGame(series);
  if (game.gameNumber !== gameNumber) {
    throw new ConflictError(`The board moved on to game ${game.gameNumber}. Refresh and try again.`);
  }
}

export function getScenario(id: string): ScenarioView | null {
  return load(appDb(), id);
}

export const SCENARIO_PAGE = 50;
export const SCENARIO_PAGE_MAX = 200;

export interface Page<T> {
  items: T[];
  /** Pass back to get the next (older) page; null on the last page. */
  nextCursor: string | null;
}

/** Cursor = "updatedAt|id" of the last row; stable even when rows share a timestamp. */
export function listScenarios(opts: { limit?: number; cursor?: string | null } = {}): Page<ScenarioListItem> {
  const limit = Math.min(Math.max(1, opts.limit ?? SCENARIO_PAGE), SCENARIO_PAGE_MAX);
  const db = appDb();
  let where = undefined;
  if (opts.cursor) {
    const [at, id] = opts.cursor.split("|");
    if (at && id) where = sql`(${scenario.updatedAt} < ${at} OR (${scenario.updatedAt} = ${at} AND ${scenario.id} < ${id}))`;
  }
  const rows = db
    .select({
      meta: scenario,
      games: sql<number>`(SELECT COUNT(*) FROM scenario_game g WHERE g.scenario_id = ${scenario.id})`,
      usWins: sql<number>`(SELECT COUNT(*) FROM scenario_game g WHERE g.scenario_id = ${scenario.id} AND g.winner = 'us')`,
      themWins: sql<number>`(SELECT COUNT(*) FROM scenario_game g WHERE g.scenario_id = ${scenario.id} AND g.winner = 'them')`,
    })
    .from(scenario)
    .where(where)
    .orderBy(desc(scenario.updatedAt), desc(scenario.id))
    .limit(limit + 1)
    .all();
  const items = rows
    .slice(0, limit)
    .map((r) => ({ ...r.meta, bestOf: r.meta.bestOf as BestOf, games: r.games, usWins: r.usWins, themWins: r.themWins }));
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? `${last.updatedAt}|${last.id}` : null };
}

export function countScenarios(): number {
  return appDb().select({ n: sql<number>`COUNT(*)` }).from(scenario).get()?.n ?? 0;
}

export function createScenario(input: {
  name: string;
  ourTeamId: string;
  oppTeamId: string;
  bestOf: BestOf;
  fearlessMode: FearlessMode;
  ourSide: Side;
  firstPick: Who;
}): ScenarioView {
  const db = appDb();
  const id = randomUUID();
  const series = newSeries({ bestOf: input.bestOf, fearless: input.fearlessMode, ourSide: input.ourSide, firstPick: input.firstPick });
  const game = currentGame(series);
  return db.transaction((tx) => {
    const stamp = now();
    tx.insert(scenario)
      .values({
        id,
        name: input.name,
        ourTeamId: input.ourTeamId,
        oppTeamId: input.oppTeamId,
        bestOf: input.bestOf,
        fearlessMode: input.fearlessMode,
        sourceSeriesId: null,
        createdAt: stamp,
        updatedAt: stamp,
      })
      .run();
    tx.insert(scenarioGame)
      .values({ scenarioId: id, gameNumber: 1, ourSide: game.ourSide, firstPick: game.firstPick, winner: null })
      .run();
    return mustLoad(tx, id);
  });
}

export function lockChampion(
  id: string,
  input: { gameNumber: number; seq: number; championId: string },
  known: ReadonlySet<string>,
): ScenarioView {
  return appDb().transaction((tx) => {
    const view = mustLoad(tx, id);
    expectCurrentGame(view.series, input.gameNumber);
    const step = nextStep(currentGame(view.series));
    if (!step || step.seq !== input.seq) {
      throw new ConflictError(
        step ? `That slot is taken; the next step is ${step.seq}. Refresh and try again.` : "This draft is complete.",
      );
    }
    const next = lockAction(view.series, input.championId, known);
    const action = currentGame(next).actions.at(-1);
    if (!action) throw new ConflictError("Nothing was locked.");
    tx.insert(scenarioAction)
      .values({
        scenarioId: id,
        scenarioGameId: gameRowId(tx, id, input.gameNumber),
        seq: action.seq,
        kind: action.kind,
        team: action.team,
        championId: action.championId,
      })
      .run();
    touch(tx, id);
    return mustLoad(tx, id);
  });
}

export function undoLast(id: string, expected: UndoExpectation): ScenarioView {
  return appDb().transaction((tx) => {
    const view = mustLoad(tx, id);
    if (!sameUndoState(undoExpectation(view.series), expected)) {
      throw new ConflictError("This draft changed somewhere else (another tab?). Showing the latest state; undo again if you still want to.");
    }
    const before = currentGame(view.series);
    const { undone } = undo(view.series);
    const rowId = gameRowId(tx, id, before.gameNumber);
    if (undone === "game") {
      tx.delete(scenarioGame).where(eq(scenarioGame.id, rowId)).run();
    } else if (undone === "winner") {
      tx.update(scenarioGame).set({ winner: null }).where(eq(scenarioGame.id, rowId)).run();
    } else {
      const last = before.actions.at(-1);
      if (last) {
        tx.delete(scenarioAction)
          .where(and(eq(scenarioAction.scenarioGameId, rowId), eq(scenarioAction.seq, last.seq)))
          .run();
      }
    }
    touch(tx, id);
    return mustLoad(tx, id);
  });
}

export function recordWinner(id: string, input: { gameNumber: number; winner: Who }): ScenarioView {
  return appDb().transaction((tx) => {
    const view = mustLoad(tx, id);
    expectCurrentGame(view.series, input.gameNumber);
    setWinner(view.series, input.winner);
    tx.update(scenarioGame)
      .set({ winner: input.winner })
      .where(eq(scenarioGame.id, gameRowId(tx, id, input.gameNumber)))
      .run();
    touch(tx, id);
    return mustLoad(tx, id);
  });
}

export function beginNextGame(id: string, input: { gameNumber: number; ourSide: Side; firstPick: Who }): ScenarioView {
  return appDb().transaction((tx) => {
    const view = mustLoad(tx, id);
    expectCurrentGame(view.series, input.gameNumber - 1);
    const next = startNextGame(view.series, { ourSide: input.ourSide, firstPick: input.firstPick });
    const game = currentGame(next);
    tx.insert(scenarioGame)
      .values({ scenarioId: id, gameNumber: game.gameNumber, ourSide: game.ourSide, firstPick: game.firstPick, winner: null })
      .run();
    touch(tx, id);
    return mustLoad(tx, id);
  });
}

export function deleteScenario(id: string): void {
  const result = appDb().delete(scenario).where(eq(scenario.id, id)).run();
  if (result.changes === 0) throw new NotFoundError();
}

export function createFromRecorded(input: {
  name: string;
  ourTeamId: string;
  oppTeamId: string;
  sourceSeriesId: string;
  bestOf: number;
  games: RecordedGame[];
}): ScenarioView {
  const result = replayRecorded(input.games, input.ourTeamId, input.bestOf);
  if (result.problems.length > 0 || !result.series) throw new ReplayError(result.problems);
  const series = result.series;
  const id = randomUUID();
  return appDb().transaction((tx) => {
    const stamp = now();
    tx.insert(scenario)
      .values({
        id,
        name: input.name,
        ourTeamId: input.ourTeamId,
        oppTeamId: input.oppTeamId,
        bestOf: series.bestOf,
        fearlessMode: series.fearless,
        sourceSeriesId: input.sourceSeriesId,
        createdAt: stamp,
        updatedAt: stamp,
      })
      .run();
    for (const g of series.games) {
      const row = tx
        .insert(scenarioGame)
        .values({ scenarioId: id, gameNumber: g.gameNumber, ourSide: g.ourSide, firstPick: g.firstPick, winner: g.winner })
        .returning({ id: scenarioGame.id })
        .get();
      for (const a of g.actions) {
        tx.insert(scenarioAction)
          .values({ scenarioId: id, scenarioGameId: row.id, seq: a.seq, kind: a.kind, team: a.team, championId: a.championId })
          .run();
      }
    }
    return mustLoad(tx, id);
  });
}

/**
 * Fearless draft engine. Pure functions over plain data: no framework, no I/O.
 *
 * Draft order follows the *first-pick team* (F), not blue side. Since 2025 the team with
 * the choice can take first pick from red side, and in the GRID data 243 of 1,736 games
 * did exactly that. Order (verified on 1,723 games):
 *   bans  F S F S F S · picks F S S F F S · bans S F S F · picks S F F S
 *
 * Hard Fearless: a champion picked in an earlier game of the series can't be picked
 * again by either team. Bans never lock anything.
 */

export type Side = "blue" | "red";
export type Who = "us" | "them";
export type Kind = "ban" | "pick";
export type FearlessMode = "hard" | "off";
export type BestOf = 1 | 3 | 5;

export interface DraftStep {
  seq: number;
  kind: Kind;
  by: "F" | "S";
}

const ORDER = "FSFSFS" + "FSSFFS" + "SFSF" + "SFFS";
const KINDS: Kind[] = [
  ...Array<Kind>(6).fill("ban"),
  ...Array<Kind>(6).fill("pick"),
  ...Array<Kind>(4).fill("ban"),
  ...Array<Kind>(4).fill("pick"),
];

export const DRAFT_ORDER: readonly DraftStep[] = Object.freeze(
  KINDS.map((kind, i) => ({ seq: i + 1, kind, by: ORDER[i] === "F" ? "F" : "S" }) as const),
);
export const DRAFT_LENGTH = DRAFT_ORDER.length;

export interface DraftAction {
  seq: number;
  kind: Kind;
  team: Who;
  championId: string;
}

export interface GameState {
  gameNumber: number;
  ourSide: Side;
  firstPick: Who;
  winner: Who | null;
  actions: DraftAction[];
}

export interface SeriesState {
  bestOf: BestOf;
  fearless: FearlessMode;
  games: GameState[];
}

export interface NextStep {
  seq: number;
  kind: Kind;
  team: Who;
}

export type DraftErrorCode =
  | "series_over"
  | "game_complete"
  | "game_not_complete"
  | "winner_not_set"
  | "unknown_champion"
  | "used_this_game"
  | "fearless_locked"
  | "nothing_to_undo"
  | "bad_game";

export class DraftError extends Error {
  constructor(
    public readonly code: DraftErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DraftError";
  }
}

export function winsNeeded(bestOf: BestOf): number {
  return Math.ceil(bestOf / 2);
}

export function other(who: Who): Who {
  return who === "us" ? "them" : "us";
}

export function teamForStep(step: DraftStep, firstPick: Who): Who {
  return step.by === "F" ? firstPick : other(firstPick);
}

export function sideOf(game: GameState, who: Who): Side {
  if (who === "us") return game.ourSide;
  return game.ourSide === "blue" ? "red" : "blue";
}

export function newSeries(opts: {
  bestOf: BestOf;
  fearless: FearlessMode;
  ourSide: Side;
  firstPick: Who;
}): SeriesState {
  return {
    bestOf: opts.bestOf,
    fearless: opts.fearless,
    games: [{ gameNumber: 1, ourSide: opts.ourSide, firstPick: opts.firstPick, winner: null, actions: [] }],
  };
}

export function score(series: SeriesState): { us: number; them: number } {
  let us = 0;
  let them = 0;
  for (const g of series.games) {
    if (g.winner === "us") us += 1;
    if (g.winner === "them") them += 1;
  }
  return { us, them };
}

export function seriesWinner(series: SeriesState): Who | null {
  const s = score(series);
  const need = winsNeeded(series.bestOf);
  if (s.us >= need) return "us";
  if (s.them >= need) return "them";
  return null;
}

export function currentGame(series: SeriesState): GameState {
  const game = series.games[series.games.length - 1];
  if (!game) throw new DraftError("bad_game", "series has no games");
  return game;
}

export function nextStep(game: GameState): NextStep | null {
  const step = DRAFT_ORDER[game.actions.length];
  if (!step) return null;
  return { seq: step.seq, kind: step.kind, team: teamForStep(step, game.firstPick) };
}

/** Champions picked in games before `gameNumber`, mapped to the game that used them. */
export function fearlessLocks(series: SeriesState, gameNumber: number): Map<string, number> {
  const locks = new Map<string, number>();
  if (series.fearless === "off") return locks;
  for (const g of series.games) {
    if (g.gameNumber >= gameNumber) continue;
    for (const a of g.actions) {
      if (a.kind === "pick" && !locks.has(a.championId)) locks.set(a.championId, g.gameNumber);
    }
  }
  return locks;
}

export function usedInGame(game: GameState): Map<string, DraftAction> {
  return new Map(game.actions.map((a) => [a.championId, a]));
}

export type Availability =
  | { ok: true }
  | { ok: false; code: "fearless_locked"; game: number }
  | { ok: false; code: "used_this_game"; kind: Kind; team: Who };

export function availability(series: SeriesState, championId: string): Availability {
  const game = currentGame(series);
  const used = usedInGame(game).get(championId);
  if (used) return { ok: false, code: "used_this_game", kind: used.kind, team: used.team };
  const lockedIn = fearlessLocks(series, game.gameNumber).get(championId);
  if (lockedIn !== undefined) return { ok: false, code: "fearless_locked", game: lockedIn };
  return { ok: true };
}

/** Champions that can still be *picked* later in the series (after the current game). */
export function futureUnavailable(series: SeriesState): Set<string> {
  const out = new Set<string>(fearlessLocks(series, Number.MAX_SAFE_INTEGER).keys());
  if (series.fearless === "off") {
    for (const a of currentGame(series).actions) if (a.kind === "pick") out.add(a.championId);
  }
  return out;
}

export function checkAction(
  series: SeriesState,
  championId: string,
  known?: ReadonlySet<string>,
): NextStep {
  if (seriesWinner(series)) throw new DraftError("series_over", "The series is already decided.");
  const game = currentGame(series);
  const step = nextStep(game);
  if (!step) {
    throw new DraftError("game_complete", `Game ${game.gameNumber} draft is complete. Set the winner.`);
  }
  if (known && !known.has(championId)) {
    throw new DraftError("unknown_champion", "Unknown champion.");
  }
  const avail = availability(series, championId);
  if (!avail.ok) {
    if (avail.code === "used_this_game") {
      const verb = avail.kind === "ban" ? "banned" : "picked";
      throw new DraftError("used_this_game", `Already ${verb} this game by ${avail.team === "us" ? "us" : "them"}.`);
    }
    throw new DraftError("fearless_locked", `Locked by Fearless: picked in game ${avail.game}.`);
  }
  return step;
}

function replaceCurrent(series: SeriesState, game: GameState): SeriesState {
  return { ...series, games: [...series.games.slice(0, -1), game] };
}

function appendStep(series: SeriesState, step: NextStep, championId: string): SeriesState {
  const game = currentGame(series);
  return replaceCurrent(series, {
    ...game,
    actions: [...game.actions, { seq: step.seq, kind: step.kind, team: step.team, championId }],
  });
}

/**
 * Record the next step without checking availability. Only for replaying recorded data,
 * where an action that breaks a rule must still occupy its slot so later steps stay
 * aligned. `as` keeps the recorded kind and team when the recording disagrees with the
 * pro order (a banned champion must not become a Fearless lock).
 */
export function recordUnchecked(
  series: SeriesState,
  championId: string,
  as?: { kind: Kind; team: Who },
): SeriesState {
  const step = nextStep(currentGame(series));
  if (!step) throw new DraftError("game_complete", "This draft is complete.");
  return appendStep(series, as ? { ...step, ...as } : step, championId);
}

export function lockAction(
  series: SeriesState,
  championId: string,
  known?: ReadonlySet<string>,
): SeriesState {
  const step = checkAction(series, championId, known);
  return appendStep(series, step, championId);
}

export function setWinner(series: SeriesState, winner: Who): SeriesState {
  const game = currentGame(series);
  if (game.actions.length < DRAFT_LENGTH) {
    throw new DraftError("game_not_complete", "Finish the draft before setting the winner.");
  }
  if (game.winner) throw new DraftError("game_complete", `Game ${game.gameNumber} already has a winner.`);
  return replaceCurrent(series, { ...game, winner });
}

export function canStartNextGame(series: SeriesState): boolean {
  const game = currentGame(series);
  return game.winner !== null && seriesWinner(series) === null && series.games.length < series.bestOf;
}

export function startNextGame(series: SeriesState, opts: { ourSide: Side; firstPick: Who }): SeriesState {
  const game = currentGame(series);
  if (game.winner === null) throw new DraftError("winner_not_set", "Set the winner of the current game first.");
  if (!canStartNextGame(series)) throw new DraftError("series_over", "The series is already decided.");
  return {
    ...series,
    games: [
      ...series.games,
      { gameNumber: game.gameNumber + 1, ourSide: opts.ourSide, firstPick: opts.firstPick, winner: null, actions: [] },
    ],
  };
}

export type UndoKind = "action" | "winner" | "game";

/** Undo the most recent change: a game start, a winner, or a draft action, in that order. */
/**
 * What a client believes the current game looks like. Undo carries it so a stale view (a
 * second tab, a queued request) can't remove something it never showed.
 */
export interface UndoExpectation {
  gameNumber: number;
  actions: number;
  winner: Who | null;
}

export function undoExpectation(series: SeriesState): UndoExpectation {
  const game = currentGame(series);
  return { gameNumber: game.gameNumber, actions: game.actions.length, winner: game.winner };
}

export function sameUndoState(a: UndoExpectation, b: UndoExpectation): boolean {
  return a.gameNumber === b.gameNumber && a.actions === b.actions && a.winner === b.winner;
}

export function undo(series: SeriesState): { series: SeriesState; undone: UndoKind } {
  const game = currentGame(series);
  if (game.actions.length === 0 && series.games.length > 1) {
    return { series: { ...series, games: series.games.slice(0, -1) }, undone: "game" };
  }
  if (game.winner !== null) {
    return { series: replaceCurrent(series, { ...game, winner: null }), undone: "winner" };
  }
  if (game.actions.length > 0) {
    return { series: replaceCurrent(series, { ...game, actions: game.actions.slice(0, -1) }), undone: "action" };
  }
  throw new DraftError("nothing_to_undo", "Nothing to undo.");
}

export interface PlanningContext {
  /** The game whose picks we are planning: the current game, or the next one once its draft is done. */
  gameNumber: number;
  /** Champions that can't be picked in that game. */
  unavailable: Set<string>;
  /** Games that can follow it, at most. */
  gamesLeft: number;
  /**
   * Games expected to follow it, counting each game as a coin flip from the current score
   * (0 without hard Fearless, where picks don't carry over). Weights the Burn List.
   */
  expectedFutureGames: number;
}

/** Expected games still to be played from score (us, them), each game a coin flip. */
function expectedRemaining(need: number, us: number, them: number): number {
  if (us >= need || them >= need) return 0;
  return 1 + 0.5 * expectedRemaining(need, us + 1, them) + 0.5 * expectedRemaining(need, us, them + 1);
}

/** Expected games after the next game is played from score (us, them). */
export function expectedGamesAfterNext(bestOf: BestOf, us: number, them: number): number {
  const need = winsNeeded(bestOf);
  if (us >= need || them >= need) return 0;
  return 0.5 * expectedRemaining(need, us + 1, them) + 0.5 * expectedRemaining(need, us, them + 1);
}

/** What the Burn List should plan for right now, or null once the series is decided. */
export function planningContext(series: SeriesState): PlanningContext | null {
  if (seriesWinner(series)) return null;
  const game = currentGame(series);
  const hard = series.fearless === "hard";
  const s = score(series);
  if (nextStep(game)) {
    return {
      gameNumber: game.gameNumber,
      unavailable: new Set([...fearlessLocks(series, game.gameNumber).keys(), ...usedInGame(game).keys()]),
      gamesLeft: gamesLeftAfterCurrent(series),
      expectedFutureGames: hard ? expectedGamesAfterNext(series.bestOf, s.us, s.them) : 0,
    };
  }
  const nextNumber = game.gameNumber + 1;
  if (nextNumber > series.bestOf) return null;
  // The draft is done but the game may not be: plan for the scores that keep the series going.
  const need = winsNeeded(series.bestOf);
  const scores =
    game.winner === null
      ? [
          { us: s.us + 1, them: s.them },
          { us: s.us, them: s.them + 1 },
        ].filter((x) => x.us < need && x.them < need)
      : [s];
  const expected =
    hard && scores.length > 0
      ? scores.reduce((sum, x) => sum + expectedGamesAfterNext(series.bestOf, x.us, x.them), 0) / scores.length
      : 0;
  return {
    gameNumber: nextNumber,
    unavailable: hard ? new Set(fearlessLocks(series, nextNumber).keys()) : new Set(),
    gamesLeft: Math.max(0, series.bestOf - nextNumber),
    expectedFutureGames: expected,
  };
}

/**
 * The most games that can still follow the current one. Game n of a best-of-N can be
 * followed by at most N − n more (the series only goes the distance if it stays close),
 * and by none once someone has clinched it.
 */
export function gamesLeftAfterCurrent(series: SeriesState): number {
  if (seriesWinner(series)) return 0;
  return Math.max(0, series.bestOf - currentGame(series).gameNumber);
}

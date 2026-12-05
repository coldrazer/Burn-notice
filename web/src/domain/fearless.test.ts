import { describe, expect, it } from "vitest";
import {
  DRAFT_ORDER,
  DraftError,
  type SeriesState,
  availability,
  canStartNextGame,
  currentGame,
  fearlessLocks,
  futureUnavailable,
  expectedGamesAfterNext,
  gamesLeftAfterCurrent,
  lockAction,
  newSeries,
  nextStep,
  planningContext,
  setWinner,
  startNextGame,
  undo,
} from "./fearless";

const champs = (prefix: string) => Array.from({ length: 20 }, (_, i) => `${prefix}${i + 1}`);

function draftGame(s: SeriesState, prefix: string): SeriesState {
  let out = s;
  for (const c of champs(prefix)) out = lockAction(out, c);
  return out;
}

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof DraftError) return e.code;
    throw e;
  }
  return undefined;
}

describe("draft order", () => {
  it("has 20 steps in the pro pattern", () => {
    expect(DRAFT_ORDER).toHaveLength(20);
    expect(DRAFT_ORDER.map((s) => s.by).join("")).toBe("FSFSFSFSSFFSSFSFSFFS");
    expect(DRAFT_ORDER.filter((s) => s.kind === "pick")).toHaveLength(10);
  });

  it("assigns steps to the first-pick team, whatever its side", () => {
    const s = newSeries({ bestOf: 3, fearless: "hard", ourSide: "red", firstPick: "us" });
    expect(nextStep(currentGame(s))).toEqual({ seq: 1, kind: "ban", team: "us" });
    let t = s;
    for (let i = 0; i < 6; i += 1) t = lockAction(t, `x${i}`);
    expect(nextStep(currentGame(t))).toEqual({ seq: 7, kind: "pick", team: "us" });
    t = lockAction(t, "x6");
    expect(nextStep(currentGame(t))).toEqual({ seq: 8, kind: "pick", team: "them" });
  });
});

describe("hard Fearless", () => {
  it("locks nothing in game 1", () => {
    const s = newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" });
    expect(fearlessLocks(s, 1).size).toBe(0);
  });

  it("locks picks by either team, not bans, in later games", () => {
    let s = newSeries({ bestOf: 3, fearless: "hard", ourSide: "blue", firstPick: "us" });
    s = draftGame(s, "a");
    s = setWinner(s, "us");
    s = startNextGame(s, { ourSide: "red", firstPick: "them" });
    // a1..a6 were bans: free again. a7 (our pick) and a8 (their pick) are locked.
    expect(availability(s, "a1")).toEqual({ ok: true });
    expect(availability(s, "a7")).toEqual({ ok: false, code: "fearless_locked", game: 1 });
    expect(availability(s, "a8")).toEqual({ ok: false, code: "fearless_locked", game: 1 });
    expect(errorCode(() => lockAction(s, "a8"))).toBe("fearless_locked");
    expect(lockAction(s, "a1").games[1]?.actions[0]?.championId).toBe("a1");
  });

  it("allows repeats when Fearless is off", () => {
    let s = newSeries({ bestOf: 3, fearless: "off", ourSide: "blue", firstPick: "us" });
    s = startNextGame(setWinner(draftGame(s, "a"), "us"), { ourSide: "blue", firstPick: "us" });
    expect(availability(s, "a7")).toEqual({ ok: true });
  });

  it("rejects a champion already used this game", () => {
    let s = newSeries({ bestOf: 1, fearless: "hard", ourSide: "blue", firstPick: "us" });
    s = lockAction(s, "c1");
    expect(errorCode(() => lockAction(s, "c1"))).toBe("used_this_game");
  });

  it("rejects unknown champions when a known set is given", () => {
    const s = newSeries({ bestOf: 1, fearless: "hard", ourSide: "blue", firstPick: "us" });
    expect(errorCode(() => lockAction(s, "zz", new Set(["c1"])))).toBe("unknown_champion");
  });

  it("future unavailability includes the current game's picks", () => {
    let s = newSeries({ bestOf: 3, fearless: "hard", ourSide: "blue", firstPick: "us" });
    for (const c of champs("a").slice(0, 7)) s = lockAction(s, c);
    expect(futureUnavailable(s).has("a7")).toBe(true);
    expect(futureUnavailable(s).has("a1")).toBe(false);
  });
});

describe("series flow", () => {
  it("ends a Bo3 at 2 wins and a Bo5 at 3", () => {
    let s = newSeries({ bestOf: 3, fearless: "hard", ourSide: "blue", firstPick: "us" });
    s = startNextGame(setWinner(draftGame(s, "a"), "us"), { ourSide: "blue", firstPick: "us" });
    s = setWinner(draftGame(s, "b"), "us");
    expect(canStartNextGame(s)).toBe(false);
    expect(errorCode(() => startNextGame(s, { ourSide: "blue", firstPick: "us" }))).toBe("series_over");
    expect(errorCode(() => lockAction(s, "zz"))).toBe("series_over");

    let f = newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" });
    for (const [i, w] of (["us", "them", "us", "them"] as const).entries()) {
      f = setWinner(draftGame(f, `g${i}-`), w);
      f = startNextGame(f, { ourSide: "blue", firstPick: "us" });
    }
    expect(currentGame(f).gameNumber).toBe(5);
    expect(fearlessLocks(f, 5).size).toBe(40);
    expect(gamesLeftAfterCurrent(f)).toBe(0);
  });

  it("needs a complete draft before a winner", () => {
    const s = lockAction(newSeries({ bestOf: 3, fearless: "hard", ourSide: "blue", firstPick: "us" }), "c1");
    expect(errorCode(() => setWinner(s, "us"))).toBe("game_not_complete");
    expect(errorCode(() => startNextGame(s, { ourSide: "blue", firstPick: "us" }))).toBe("winner_not_set");
  });

  it("undoes a game start, then the winner, then actions", () => {
    let s = newSeries({ bestOf: 3, fearless: "hard", ourSide: "blue", firstPick: "us" });
    s = startNextGame(setWinner(draftGame(s, "a"), "them"), { ourSide: "red", firstPick: "us" });
    let r = undo(s);
    expect(r.undone).toBe("game");
    expect(r.series.games).toHaveLength(1);
    r = undo(r.series);
    expect(r.undone).toBe("winner");
    expect(currentGame(r.series).winner).toBeNull();
    r = undo(r.series);
    expect(r.undone).toBe("action");
    expect(currentGame(r.series).actions).toHaveLength(19);
    const empty = newSeries({ bestOf: 1, fearless: "hard", ourSide: "blue", firstPick: "us" });
    expect(errorCode(() => undo(empty))).toBe("nothing_to_undo");
  });

  it("plans the next game once the current draft is complete", () => {
    let s = newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" });
    s = lockAction(s, "a1");
    const during = planningContext(s);
    expect(during?.gameNumber).toBe(1);
    expect(during?.unavailable.has("a1")).toBe(true);
    expect(during?.gamesLeft).toBe(4);
    s = draftGame(newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" }), "a");
    const after = planningContext(s);
    expect(after?.gameNumber).toBe(2);
    expect(after?.unavailable.has("a7")).toBe(true); // picked in game 1: locked
    expect(after?.unavailable.has("a1")).toBe(false); // banned in game 1: free
    expect(after?.gamesLeft).toBe(3);
    const bo1 = draftGame(newSeries({ bestOf: 1, fearless: "hard", ourSide: "blue", firstPick: "us" }), "a");
    expect(planningContext(bo1)).toBeNull();
  });

  it("expects games after the next one from the score, each game a coin flip", () => {
    expect(expectedGamesAfterNext(5, 0, 0)).toBeCloseTo(3.125, 10); // a Bo5 lasts 4.125 on average
    expect(expectedGamesAfterNext(3, 0, 0)).toBeCloseTo(1.5, 10);
    expect(expectedGamesAfterNext(5, 2, 0)).toBeCloseTo(0.75, 10);
    expect(expectedGamesAfterNext(5, 2, 2)).toBe(0);
    expect(expectedGamesAfterNext(1, 0, 0)).toBe(0);
    expect(expectedGamesAfterNext(5, 3, 0)).toBe(0);
  });

  it("weights the plan by the expected games, and by none without Fearless", () => {
    const s = newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" });
    expect(planningContext(s)?.expectedFutureGames).toBeCloseTo(3.125, 10);
    const off = newSeries({ bestOf: 5, fearless: "off", ourSide: "blue", firstPick: "us" });
    expect(planningContext(off)?.expectedFutureGames).toBe(0);
    // Draft of game 1 done, no winner yet: average over the scores that keep the series going.
    const done = draftGame(newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" }), "a");
    expect(planningContext(done)?.expectedFutureGames).toBeCloseTo(expectedGamesAfterNext(5, 1, 0), 10);
    // Bo3, game 2 drafted at 1–0: only 1–1 continues, and game 3 would be the last.
    let bo3 = draftGame(newSeries({ bestOf: 3, fearless: "hard", ourSide: "blue", firstPick: "us" }), "a");
    bo3 = setWinner(bo3, "us");
    bo3 = draftGame(startNextGame(bo3, { ourSide: "red", firstPick: "them" }), "b");
    expect(planningContext(bo3)?.gameNumber).toBe(3);
    expect(planningContext(bo3)?.expectedFutureGames).toBe(0);
  });

  it("counts games left after the current one", () => {
    const s = newSeries({ bestOf: 5, fearless: "hard", ourSide: "blue", firstPick: "us" });
    expect(gamesLeftAfterCurrent(s)).toBe(4);
    const one = newSeries({ bestOf: 1, fearless: "hard", ourSide: "blue", firstPick: "us" });
    expect(gamesLeftAfterCurrent(one)).toBe(0);
  });
});

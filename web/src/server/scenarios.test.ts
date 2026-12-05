/**
 * Integration tests for the scenario store on a real SQLite file (no mocked SQL), migrated
 * with the real migrations. Each test file gets its own temp database.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_ORDER, DraftError, undoExpectation } from "@/domain/fearless";
import type { RecordedGame } from "@/domain/replay";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "burn-it-"));
process.env.BURN_APP_DB = path.join(dir, "app.sqlite");
process.env.BURN_DATA_DIR = dir;

type Store = typeof import("./scenarios");
let store: Store;
const known = new Set(Array.from({ length: 60 }, (_, i) => `c${i + 1}`));

beforeAll(async () => {
  store = await import("./scenarios");
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function create(bestOf: 1 | 3 | 5 = 3) {
  return store.createScenario({
    name: "Test",
    ourTeamId: "1",
    oppTeamId: "2",
    bestOf,
    fearlessMode: "hard",
    ourSide: "blue",
    firstPick: "us",
  });
}

function seriesOf(id: string) {
  const view = store.getScenario(id);
  if (!view) throw new Error(`scenario ${id} missing`);
  return view.series;
}

function draftGame(id: string, gameNumber: number, offset: number) {
  let view = store.getScenario(id);
  for (let seq = 1; seq <= 20; seq += 1) {
    view = store.lockChampion(id, { gameNumber, seq, championId: `c${offset + seq}` }, known);
  }
  return view;
}

describe("scenario store (real SQLite)", () => {
  it("creates, persists and reloads a scenario", () => {
    const view = create();
    expect(view.series.games).toHaveLength(1);
    expect(store.getScenario(view.meta.id)?.meta.name).toBe("Test");
    expect(store.getScenario("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("locks in order, rejects stale steps and unknown champions", () => {
    const { meta } = create();
    const v1 = store.lockChampion(meta.id, { gameNumber: 1, seq: 1, championId: "c1" }, known);
    expect(v1.series.games[0]?.actions).toEqual([{ seq: 1, kind: "ban", team: "us", championId: "c1" }]);
    expect(() => store.lockChampion(meta.id, { gameNumber: 1, seq: 1, championId: "c2" }, known)).toThrow(store.ConflictError);
    expect(() => store.lockChampion(meta.id, { gameNumber: 2, seq: 2, championId: "c2" }, known)).toThrow(store.ConflictError);
    expect(() => store.lockChampion(meta.id, { gameNumber: 1, seq: 2, championId: "nope" }, known)).toThrow(DraftError);
    expect(() => store.lockChampion(meta.id, { gameNumber: 1, seq: 2, championId: "c1" }, known)).toThrow(DraftError);
    expect(store.getScenario(meta.id)?.series.games[0]?.actions).toHaveLength(1);
  });

  it("enforces hard Fearless in the database write path", () => {
    const { meta } = create();
    draftGame(meta.id, 1, 0);
    store.recordWinner(meta.id, { gameNumber: 1, winner: "them" });
    store.beginNextGame(meta.id, { gameNumber: 2, ourSide: "red", firstPick: "us" });
    const pickSeq = DRAFT_ORDER.find((s) => s.kind === "pick")?.seq ?? 7;
    expect(() => store.lockChampion(meta.id, { gameNumber: 2, seq: 1, championId: `c${pickSeq}` }, known)).toThrow(
      /Locked by Fearless/,
    );
    // A game-1 ban is free again.
    const v = store.lockChampion(meta.id, { gameNumber: 2, seq: 1, championId: "c1" }, known);
    expect(v.series.games[1]?.actions[0]?.championId).toBe("c1");
  });

  it("undoes across the game boundary in the database", () => {
    const { meta } = create();
    draftGame(meta.id, 1, 0);
    store.recordWinner(meta.id, { gameNumber: 1, winner: "us" });
    store.beginNextGame(meta.id, { gameNumber: 2, ourSide: "blue", firstPick: "them" });
    const undoNow = () => store.undoLast(meta.id, undoExpectation(seriesOf(meta.id)));
    expect(undoNow().series.games).toHaveLength(1);
    expect(undoNow().series.games[0]?.winner).toBeNull();
    expect(undoNow().series.games[0]?.actions).toHaveLength(19);
  });

  it("refuses an undo from a stale view and changes nothing", () => {
    const { meta } = create();
    store.lockChampion(meta.id, { gameNumber: 1, seq: 1, championId: "c1" }, known);
    const stale = undoExpectation(seriesOf(meta.id)); // a tab that saw 1 action
    store.lockChampion(meta.id, { gameNumber: 1, seq: 2, championId: "c2" }, known); // another tab locks
    expect(() => store.undoLast(meta.id, stale)).toThrow(store.ConflictError);
    expect(store.getScenario(meta.id)?.series.games[0]?.actions).toHaveLength(2);
    const fresh = undoExpectation(seriesOf(meta.id));
    expect(store.undoLast(meta.id, fresh).series.games[0]?.actions.map((a) => a.championId)).toEqual(["c1"]);
  });

  it("refuses a winner before the draft is complete and a game after the series is over", () => {
    const { meta } = create(1);
    expect(() => store.recordWinner(meta.id, { gameNumber: 1, winner: "us" })).toThrow(DraftError);
    draftGame(meta.id, 1, 0);
    store.recordWinner(meta.id, { gameNumber: 1, winner: "us" });
    expect(() => store.beginNextGame(meta.id, { gameNumber: 2, ourSide: "blue", firstPick: "us" })).toThrow(DraftError);
  });

  it("deletes with cascade and reports missing scenarios", () => {
    const { meta } = create();
    draftGame(meta.id, 1, 0);
    store.deleteScenario(meta.id);
    expect(store.getScenario(meta.id)).toBeNull();
    expect(() => store.deleteScenario(meta.id)).toThrow(store.NotFoundError);
  });

  it("imports a recorded series and rejects one with problems", () => {
    const game = (n: number, offset: number): RecordedGame => ({
      gameNumber: n,
      blueTeamId: "1",
      redTeamId: "2",
      firstPickTeamId: "2",
      winnerTeamId: "1",
      actions: DRAFT_ORDER.map((s) => ({ seq: s.seq, kind: s.kind, teamId: s.by === "F" ? "2" : "1", championId: `c${offset + s.seq}` })),
    });
    const view = store.createFromRecorded({ name: "Replay", ourTeamId: "1", oppTeamId: "2", sourceSeriesId: "9", bestOf: 3, games: [game(1, 0), game(2, 20)] });
    expect(view.series.games.map((g) => [g.winner, g.firstPick, g.actions.length])).toEqual([
      ["us", "them", 20],
      ["us", "them", 20],
    ]);
    const broken = game(2, 0); // repeats game 1's picks: breaks Fearless
    expect(() =>
      store.createFromRecorded({ name: "Bad", ourTeamId: "1", oppTeamId: "2", sourceSeriesId: "9", bestOf: 3, games: [game(1, 0), broken] }),
    ).toThrow(store.ReplayError);
  });

  it("pages the list with a stable cursor", () => {
    for (let i = 0; i < 5; i += 1) create();
    const total = store.countScenarios();
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      const page = store.listScenarios({ limit: 2, cursor });
      for (const s of page.items) {
        expect(seen.has(s.id)).toBe(false);
        seen.add(s.id);
      }
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.size).toBe(total);
    expect(store.listScenarios({ limit: 10_000 }).items.length).toBeLessThanOrEqual(store.SCENARIO_PAGE_MAX);
  });
});

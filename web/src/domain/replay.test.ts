import { describe, expect, it } from "vitest";
import { DRAFT_ORDER } from "./fearless";
import { type RecordedGame, replayRecorded, toBestOf } from "./replay";

const US = "1";
const THEM = "2";

function recorded(gameNumber: number, firstPick: string, prefix: string, winner: string | null): RecordedGame {
  return {
    gameNumber,
    blueTeamId: US,
    redTeamId: THEM,
    firstPickTeamId: firstPick,
    winnerTeamId: winner,
    actions: DRAFT_ORDER.map((s) => ({
      seq: s.seq,
      kind: s.kind,
      teamId: (s.by === "F") === (firstPick === US) ? US : THEM,
      championId: `${prefix}${s.seq}`,
    })),
  };
}

describe("replayRecorded", () => {
  it("replays a clean Bo3 with red-side first pick", () => {
    const r = replayRecorded([recorded(1, US, "a", US), recorded(2, THEM, "b", US)], US, 3);
    expect(r.problems).toEqual([]);
    expect(r.gamesReplayed).toBe(2);
    expect(r.series?.games[1]?.firstPick).toBe("them");
  });

  it("flags a champion picked twice as a Fearless problem", () => {
    const g2 = recorded(2, US, "b", US);
    const repeated = g2.actions.find((a) => a.seq === 7);
    if (repeated) repeated.championId = "a7";
    const r = replayRecorded([recorded(1, US, "a", THEM), g2], US, 3);
    expect(r.problems.map((p) => p.kind)).toEqual(["fearless"]);
  });

  it("flags swapped actions as order anomalies", () => {
    const g = recorded(1, US, "a", US);
    const [x, y] = [g.actions[0], g.actions[1]];
    if (x && y) [x.teamId, y.teamId] = [y.teamId, x.teamId];
    const r = replayRecorded([g], US, 1);
    expect(r.problems.filter((p) => p.kind === "order")).toHaveLength(2);
  });

  it("keeps a recorded ban as a ban when the recording breaks the order", () => {
    // Game 1 records seq 12 as a ban and seq 13 as a pick (swapped labels, as in GRID).
    const g1 = recorded(1, US, "a", US);
    const s12 = g1.actions.find((a) => a.seq === 12);
    const s13 = g1.actions.find((a) => a.seq === 13);
    if (s12 && s13) [s12.kind, s13.kind] = ["ban", "pick"];
    // Game 2 legitimately picks the champion that game 1 banned at seq 12.
    const g2 = recorded(2, US, "b", US);
    const pick = g2.actions.find((a) => a.seq === 7);
    if (pick) pick.championId = "a12";
    const r = replayRecorded([g1, g2], US, 3);
    expect(r.problems.filter((p) => p.kind === "fearless")).toEqual([]);
    expect(r.problems.filter((p) => p.kind === "order")).toHaveLength(2);
  });

  it("stops at gaps and incomplete drafts", () => {
    expect(replayRecorded([recorded(2, US, "a", US)], US, 3).problems[0]?.kind).toBe("gap");
    const short = recorded(1, US, "a", US);
    short.actions = short.actions.slice(0, 19);
    expect(replayRecorded([short], US, 1).problems[0]?.kind).toBe("incomplete");
  });

  it("maps unusual best-of values", () => {
    expect(toBestOf(5, 2)).toBe(5);
    expect(toBestOf(7, 2)).toBe(3);
    expect(toBestOf(0, 1)).toBe(1);
  });
});

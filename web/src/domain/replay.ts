/**
 * Replay a recorded series through the Fearless engine. Used to load real series onto the
 * board and, in `make replay-check`, to prove the engine accepts every real draft.
 */

import {
  type BestOf,
  DraftError,
  type SeriesState,
  currentGame,
  lockAction,
  newSeries,
  nextStep,
  recordUnchecked,
  setWinner,
  startNextGame,
} from "./fearless";

export interface RecordedGame {
  gameNumber: number;
  blueTeamId: string;
  redTeamId: string;
  firstPickTeamId: string | null;
  winnerTeamId: string | null;
  actions: { seq: number; kind: "ban" | "pick"; teamId: string; championId: string }[];
}

export type ReplayProblemKind = "fearless" | "order" | "incomplete" | "gap" | "no_first_pick" | "no_winner";

export interface ReplayProblem {
  gameNumber: number;
  seq?: number;
  kind: ReplayProblemKind;
  message: string;
}

export interface ReplayResult {
  series: SeriesState | null;
  problems: ReplayProblem[];
  gamesReplayed: number;
}

export function toBestOf(n: number, games: number): BestOf {
  if (n === 1 || n === 3 || n === 5) return n;
  if (games <= 1) return 1;
  return games <= 3 ? 3 : 5;
}

/**
 * Replays games in order until the first problem that makes the rest meaningless
 * (a gap, an incomplete draft, a missing winner). Order anomalies are recorded and the
 * recorded champion is still locked, so Fearless keeps being checked.
 */
export function replayRecorded(
  games: readonly RecordedGame[],
  usTeamId: string,
  bestOfHint: number,
): ReplayResult {
  const problems: ReplayProblem[] = [];
  const ordered = [...games].sort((a, b) => a.gameNumber - b.gameNumber);
  const bestOf = toBestOf(bestOfHint, ordered.length);
  let series: SeriesState | null = null;
  let replayed = 0;

  for (const [index, g] of ordered.entries()) {
    if (g.gameNumber !== index + 1) {
      problems.push({ gameNumber: g.gameNumber, kind: "gap", message: `Game ${index + 1} is missing from the data.` });
      break;
    }
    if (g.actions.length !== 20) {
      problems.push({
        gameNumber: g.gameNumber,
        kind: "incomplete",
        message: `Only ${g.actions.length} of 20 draft actions were recorded.`,
      });
      break;
    }

    if (!g.firstPickTeamId) {
      problems.push({ gameNumber: g.gameNumber, kind: "no_first_pick", message: "No first-pick team recorded." });
      break;
    }
    const ourSide = g.blueTeamId === usTeamId ? "blue" : "red";
    const firstPick = g.firstPickTeamId === usTeamId ? "us" : "them";
    try {
      series = series === null
        ? newSeries({ bestOf, fearless: "hard", ourSide, firstPick })
        : startNextGame(series, { ourSide, firstPick });
    } catch (e) {
      if (!(e instanceof DraftError)) throw e;
      problems.push({ gameNumber: g.gameNumber, kind: "no_winner", message: e.message });
      break;
    }

    for (const a of [...g.actions].sort((x, y) => x.seq - y.seq)) {
      const step = nextStep(currentGame(series));
      const team = a.teamId === usTeamId ? "us" : "them";
      if (step && (step.team !== team || step.kind !== a.kind || step.seq !== a.seq)) {
        problems.push({
          gameNumber: g.gameNumber,
          seq: a.seq,
          kind: "order",
          message: `Recorded ${a.kind} by ${team} at seq ${a.seq}; the pro order expects a ${step.kind} by ${step.team}.`,
        });
        // Keep what was recorded so a recorded ban never turns into a Fearless lock.
        series = recordUnchecked(series, a.championId, { kind: a.kind, team });
        continue;
      }
      try {
        series = lockAction(series, a.championId);
      } catch (e) {
        if (!(e instanceof DraftError)) throw e;
        problems.push({ gameNumber: g.gameNumber, seq: a.seq, kind: "fearless", message: e.message });
        // Keep the recorded action in its slot so the rest of the draft stays aligned.
        series = recordUnchecked(series, a.championId);
      }
    }

    if (!g.winnerTeamId) {
      problems.push({ gameNumber: g.gameNumber, kind: "no_winner", message: "No winner recorded." });
      replayed += 1;
      break;
    }
    series = setWinner(series, g.winnerTeamId === usTeamId ? "us" : "them");
    replayed += 1;
  }
  return { series, problems, gamesReplayed: replayed };
}

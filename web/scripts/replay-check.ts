/**
 * make replay-check: replay every recorded series in grid.sqlite through the Fearless
 * engine (web/src/domain). Fails if any real draft breaks hard Fearless, or if more than 1%
 * of games break the draft order (a handful are GRID recording anomalies; more would mean
 * our side / first-pick mapping is wrong).
 */

import path from "node:path";
import Database from "better-sqlite3";
import { type ReplayProblemKind, replayRecorded } from "../src/domain/replay";
import { replaySeries } from "../src/server/gridQueries";

const dataDir = path.resolve(process.env.BURN_DATA_DIR ?? path.join(process.cwd(), "..", ".data"));
const file = path.join(dataDir, "grid.sqlite");
let db: Database.Database;
try {
  db = new Database(file, { readonly: true, fileMustExist: true });
} catch {
  console.error(`replay-check: ${file} not found. Run \`make ingest\` first.`);
  process.exit(2);
}

const ids = (db.prepare("SELECT id FROM series ORDER BY id").all() as { id: string }[]).map((r) => r.id);
const counts: Record<ReplayProblemKind, number> = { fearless: 0, order: 0, incomplete: 0, gap: 0, no_first_pick: 0, no_winner: 0 };
const orderGames = new Set<string>();
const examples: string[] = [];
let games = 0;
let replayed = 0;
let multiGame = 0;

for (const id of ids) {
  const series = replaySeries(db, id);
  if (!series || !series.team1Id) continue;
  games += series.games.length;
  if (series.games.length > 1) multiGame += 1;
  const result = replayRecorded(series.games, series.team1Id, series.bestOf);
  replayed += result.gamesReplayed;
  for (const p of result.problems) {
    counts[p.kind] += 1;
    if (p.kind === "order") orderGames.add(`${id}:${p.gameNumber}`);
    if (p.kind === "fearless" || examples.length < 8) examples.push(`  ${p.kind.padEnd(13)} series ${id} game ${p.gameNumber}: ${p.message}`);
  }
}

const orderShare = games > 0 ? orderGames.size / games : 0;
console.log("replay-check");
console.log(`  series: ${ids.length} (${multiGame} with 2+ games); games: ${games}; games replayed: ${replayed}`);
console.log(`  Fearless violations: ${counts.fearless}`);
console.log(`  games out of draft order: ${orderGames.size} (${(orderShare * 100).toFixed(2)}%; recording anomalies, fail above 1%)`);
console.log(`  stopped early: ${counts.incomplete} incomplete drafts, ${counts.gap} missing games, ${counts.no_winner} without winner, ${counts.no_first_pick} without first pick`);
if (examples.length > 0) console.log(examples.join("\n"));

const failed = counts.fearless > 0 || orderShare > 0.01;
console.log(failed ? "Result: FAIL" : "Result: OK");
process.exit(failed ? 1 : 0);

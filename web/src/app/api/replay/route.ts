import { z } from "zod";
import { gridDb } from "@/server/db";
import { env } from "@/server/env";
import { replaySeries, team } from "@/server/gridQueries";
import { errorResponse, json, readJson } from "@/server/http";
import { NotFoundError, createFromRecorded } from "@/server/scenarios";

const replaySchema = z.object({ seriesId: z.string().regex(/^\d{1,12}$/) }).strict();

/** Load a real series from the GRID data onto a new board. */
export async function POST(request: Request): Promise<Response> {
  try {
    const { seriesId } = await readJson(request, replaySchema);
    const grid = gridDb();
    const series = replaySeries(grid, seriesId);
    if (!series || !series.team1Id || !series.team2Id) throw new NotFoundError("Series not found.");
    const { ourTeamId } = env();
    const us = series.team2Id === ourTeamId ? series.team2Id : series.team1Id;
    const them = us === series.team1Id ? series.team2Id : series.team1Id;
    const usName = team(grid, us)?.name ?? us;
    const themName = team(grid, them)?.name ?? them;
    const view = createFromRecorded({
      name: `Replay: ${usName} vs ${themName} (${series.event}, ${series.stage})`,
      ourTeamId: us,
      oppTeamId: them,
      sourceSeriesId: series.id,
      bestOf: series.bestOf,
      games: series.games,
    });
    return json(view, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

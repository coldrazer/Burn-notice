import { z } from "zod";
import { knownChampions } from "@/server/db";
import { log, requestId } from "@/server/log";
import { errorResponse, json, readJson, scenarioIdSchema } from "@/server/http";
import { lockChampion } from "@/server/scenarios";

const lockSchema = z.object({
  gameNumber: z.number().int().min(1).max(5),
  seq: z.number().int().min(1).max(20),
  championId: z.string().min(1).max(64),
}).strict();

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const input = await readJson(request, lockSchema);
    const view = lockChampion(id, input, knownChampions());
    const action = view.series.games.at(-1)?.actions.at(-1);
    log.event("action_locked", { requestId: requestId(request), scenarioId: id, game: input.gameNumber, seq: input.seq, kind: action?.kind, team: action?.team });
    return json(view);
  } catch (error) {
    return errorResponse(error, request);
  }
}

import { z } from "zod";
import { log, requestId } from "@/server/log";
import { errorResponse, json, readJson, scenarioIdSchema } from "@/server/http";
import { beginNextGame } from "@/server/scenarios";

const gameSchema = z.object({
  gameNumber: z.number().int().min(2).max(5),
  ourSide: z.enum(["blue", "red"]),
  firstPick: z.enum(["us", "them"]),
}).strict();

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const input = await readJson(request, gameSchema);
    const view = beginNextGame(id, input);
    log.event("game_advanced", { requestId: requestId(request), scenarioId: id, game: input.gameNumber, ourSide: input.ourSide, firstPick: input.firstPick });
    return json(view, 201);
  } catch (error) {
    return errorResponse(error, request);
  }
}

import { z } from "zod";
import { log, requestId } from "@/server/log";
import { errorResponse, json, readJson, scenarioIdSchema } from "@/server/http";
import { recordWinner } from "@/server/scenarios";

const winnerSchema = z.object({
  gameNumber: z.number().int().min(1).max(5),
  winner: z.enum(["us", "them"]),
}).strict();

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const input = await readJson(request, winnerSchema);
    const view = recordWinner(id, input);
    log.event("game_won", { requestId: requestId(request), scenarioId: id, game: input.gameNumber, winner: input.winner });
    return json(view);
  } catch (error) {
    return errorResponse(error, request);
  }
}

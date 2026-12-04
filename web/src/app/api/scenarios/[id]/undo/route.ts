import { log, requestId } from "@/server/log";
import { errorResponse, json, scenarioIdSchema } from "@/server/http";
import { undoLast } from "@/server/scenarios";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const view = undoLast(id);
    log.event("action_undone", { requestId: requestId(request), scenarioId: id, games: view.series.games.length });
    return json(view);
  } catch (error) {
    return errorResponse(error, request);
  }
}

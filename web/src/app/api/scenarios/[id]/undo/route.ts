import { errorResponse, json, scenarioIdSchema } from "@/server/http";
import { undoLast } from "@/server/scenarios";

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    return json(undoLast(id));
  } catch (error) {
    return errorResponse(error);
  }
}

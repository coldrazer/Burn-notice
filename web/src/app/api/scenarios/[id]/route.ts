import { io } from "next/cache";
import { log, requestId } from "@/server/log";
import { errorResponse, json, scenarioIdSchema } from "@/server/http";
import { NotFoundError, deleteScenario, getScenario } from "@/server/scenarios";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  await io();
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const view = getScenario(id);
    if (!view) throw new NotFoundError();
    return json(view);
  } catch (error) {
    return errorResponse(error, request);
  }
}

export async function DELETE(request: Request, ctx: Ctx): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    deleteScenario(id);
    log.event("scenario_deleted", { requestId: requestId(request), scenarioId: id });
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error, request);
  }
}

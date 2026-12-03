import { io } from "next/cache";
import { errorResponse, json, scenarioIdSchema } from "@/server/http";
import { NotFoundError, deleteScenario, getScenario } from "@/server/scenarios";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  await io();
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    const view = getScenario(id);
    if (!view) throw new NotFoundError();
    return json(view);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    deleteScenario(id);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}

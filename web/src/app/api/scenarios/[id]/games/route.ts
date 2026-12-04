import { z } from "zod";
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
    return json(beginNextGame(id, await readJson(request, gameSchema)), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

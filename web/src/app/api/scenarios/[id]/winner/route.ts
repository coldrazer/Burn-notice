import { z } from "zod";
import { errorResponse, json, readJson, scenarioIdSchema } from "@/server/http";
import { recordWinner } from "@/server/scenarios";

const winnerSchema = z.object({
  gameNumber: z.number().int().min(1).max(5),
  winner: z.enum(["us", "them"]),
}).strict();

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const id = scenarioIdSchema.parse((await ctx.params).id);
    return json(recordWinner(id, await readJson(request, winnerSchema)));
  } catch (error) {
    return errorResponse(error);
  }
}

import { io } from "next/cache";
import { z } from "zod";
import { gridDb } from "@/server/db";
import { env } from "@/server/env";
import { team } from "@/server/gridQueries";
import { log, requestId } from "@/server/log";
import { errorResponse, json, readJson } from "@/server/http";
import { createScenario, listScenarios } from "@/server/scenarios";

const createSchema = z.object({
  name: z.string().trim().max(80).optional(),
  oppTeamId: z.string().regex(/^\d+$/),
  bestOf: z.union([z.literal(1), z.literal(3), z.literal(5)]),
  fearlessMode: z.enum(["hard", "off"]).default("hard"),
  ourSide: z.enum(["blue", "red"]),
  firstPick: z.enum(["us", "them"]),
}).strict();

const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z
    .string()
    .max(100)
    .regex(/^[0-9T:.\-Z]+\|[0-9a-f-]{36}$/i)
    .optional(),
});

export async function GET(request: Request): Promise<Response> {
  await io();
  try {
    const q = listSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const page = listScenarios({ limit: q.limit, cursor: q.cursor });
    return json({ scenarios: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return errorResponse(error, request);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const input = await readJson(request, createSchema);
    const { ourTeamId } = env();
    if (input.oppTeamId === ourTeamId) {
      return json({ error: "invalid_input", message: "Pick an opponent other than your own team." }, 400);
    }
    const grid = gridDb();
    const us = team(grid, ourTeamId);
    const opp = team(grid, input.oppTeamId);
    if (!us) return json({ error: "invalid_input", message: `OUR_TEAM_ID ${ourTeamId} is not in the data.` }, 400);
    if (!opp) return json({ error: "invalid_input", message: "Unknown opponent." }, 400);
    const view = createScenario({
      name: input.name || `${us.name} vs ${opp.name}`,
      ourTeamId,
      oppTeamId: opp.id,
      bestOf: input.bestOf,
      fearlessMode: input.fearlessMode,
      ourSide: input.ourSide,
      firstPick: input.firstPick,
    });
    log.event("scenario_created", { requestId: requestId(request), scenarioId: view.meta.id, oppTeamId: opp.id, bestOf: input.bestOf });
    return json(view, 201);
  } catch (error) {
    return errorResponse(error, request);
  }
}

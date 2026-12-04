/**
 * Data for server-rendered pages. Each loader starts with `await io()` so nothing read
 * from the local databases is ever prerendered into the build output.
 */

import { io } from "next/cache";
import { type ScoutFilters, type ScoutSummary, insights, summarize } from "@/domain/scout";
import type { PlayerGameRow } from "@/domain/scoring";
import { iconIds } from "./assets";
import { gridDb } from "./db";
import { env } from "./env";
import {
  type Champion,
  type RosterPlayer,
  type SeriesListItem,
  type TeamSummary,
  buildInfo,
  champions,
  currentRoster,
  playerGameRows,
  scoutData,
  seriesList,
  team,
  teams,
} from "./gridQueries";
import { type ScenarioListItem, type ScenarioView, getScenario, listScenarios } from "./scenarios";

export interface TeamRef {
  id: string;
  name: string;
}

export interface WarRoomBundle {
  view: ScenarioView;
  us: TeamRef;
  them: TeamRef;
  champions: Champion[];
  ourRoster: RosterPlayer[];
  theirRoster: RosterPlayer[];
  poolRows: PlayerGameRow[];
  asOf: string;
  scout: ScoutSummary;
  scoutInsights: string[];
  iconIds: string[];
}

function teamRef(id: string): TeamRef {
  return { id, name: team(gridDb(), id)?.name ?? `Team ${id}` };
}

export async function scenariosPage(cursor?: string | null): Promise<{
  scenarios: ScenarioListItem[];
  nextCursor: string | null;
  teams: TeamSummary[];
  us: TeamRef;
  names: Record<string, string>;
}> {
  await io();
  const grid = gridDb();
  const all = teams(grid);
  const { ourTeamId } = env();
  const page = listScenarios({ cursor });
  return {
    scenarios: page.items,
    nextCursor: page.nextCursor,
    teams: all.filter((t) => t.id !== ourTeamId),
    us: teamRef(ourTeamId),
    names: Object.fromEntries(all.map((t) => [t.id, t.name])),
  };
}

export async function warRoom(id: string): Promise<WarRoomBundle | null> {
  await io();
  const view = getScenario(id);
  if (!view) return null;
  const grid = gridDb();
  const ourRoster = currentRoster(grid, view.meta.ourTeamId);
  const theirRoster = currentRoster(grid, view.meta.oppTeamId);
  const poolRows = playerGameRows(grid, [...ourRoster, ...theirRoster].map((p) => p.playerId));
  const champs = champions(grid);
  const nameOf = new Map(champs.map((c) => [c.id, c.name]));
  const { games, actions } = scoutData(grid, view.meta.oppTeamId);
  const scout = summarize(games, actions);
  return {
    view,
    us: teamRef(view.meta.ourTeamId),
    them: teamRef(view.meta.oppTeamId),
    champions: champs,
    ourRoster,
    theirRoster,
    poolRows,
    asOf: buildInfo(grid).data_as_of ?? new Date(0).toISOString(),
    scout,
    scoutInsights: insights(scout, (cid) => nameOf.get(cid) ?? cid),
    iconIds: [...iconIds()],
  };
}

export interface ScoutPageData {
  team: TeamRef;
  summary: ScoutSummary;
  insights: string[];
  roster: RosterPlayer[];
  poolRows: PlayerGameRow[];
  asOf: string;
  champions: Record<string, string>;
  events: string[];
  patches: string[];
  iconIds: string[];
}

export async function scoutPage(teamId: string, filters: ScoutFilters): Promise<ScoutPageData | null> {
  await io();
  const grid = gridDb();
  const t = team(grid, teamId);
  if (!t) return null;
  const champs = Object.fromEntries(champions(grid).map((c) => [c.id, c.name]));
  const { games, actions } = scoutData(grid, teamId);
  const summary = summarize(games, actions, filters);
  const roster = currentRoster(grid, teamId);
  return {
    team: t,
    summary,
    insights: insights(summary, (cid) => champs[cid] ?? cid),
    roster,
    poolRows: playerGameRows(grid, roster.map((p) => p.playerId)),
    asOf: buildInfo(grid).data_as_of ?? "",
    champions: champs,
    events: [...new Set(games.map((g) => g.event))].sort(),
    patches: [...new Set(games.map((g) => g.patch).filter((p): p is string => Boolean(p)))],
    iconIds: [...iconIds()],
  };
}

export async function replayPage(opts: { teamId?: string; cursor?: string }): Promise<{
  series: SeriesListItem[];
  nextCursor: string | null;
  teams: TeamSummary[];
  teamId: string | undefined;
}> {
  await io();
  const grid = gridDb();
  const page = seriesList(grid, { teamId: opts.teamId, limit: 25, cursor: opts.cursor });
  return { series: page.items, nextCursor: page.nextCursor, teams: teams(grid), teamId: opts.teamId };
}

export async function ourTeamId(): Promise<string> {
  await io();
  return env().ourTeamId;
}

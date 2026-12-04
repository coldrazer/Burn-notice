import path from "node:path";
import { type Page, expect, test } from "@playwright/test";
import Database from "better-sqlite3";

/** The core loop, from a cold start: requires `make ingest` to have built grid.sqlite. */

const OPPONENT = "Team Liquid Alienware";

async function lockNext(page: Page, expectAfter: RegExp) {
  await page.getByRole("button", { name: /, Available$/ }).first().click();
  await expect(page.locator("#draft-status")).toHaveText(expectAfter);
}

test("create, draft game 1, advance, reload, Fearless locks hold", async ({ page }) => {
  await page.goto("/scenarios");
  await expect(page.getByRole("heading", { name: "Scenarios" })).toBeVisible();

  const opponent = page.getByLabel("Opponent");
  const value = await opponent.locator("option", { hasText: OPPONENT }).first().getAttribute("value");
  expect(value).toBeTruthy();
  await opponent.selectOption(value ?? "");
  await page.getByLabel("Format").selectOption("5");
  await page.getByLabel("Our side, game 1").selectOption("red");
  await page.getByLabel("First pick, game 1").selectOption("us");
  await page.getByRole("button", { name: "Open war room" }).click();
  await page.waitForURL(/\/war-room\/[0-9a-f-]{36}$/);

  // Scout panel and Burn List render with real data.
  await expect(page.getByRole("heading", { name: `Scout: ${OPPONENT}` })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Burn List" })).toBeVisible();
  await expect(page.locator("#draft-status")).toContainText("step 1 of 20");

  for (let step = 2; step <= 20; step += 1) {
    await lockNext(page, new RegExp(`step ${step} of 20`));
  }
  await lockNext(page, /draft complete/);

  // The champion picked at step 7 (our first pick, red side).
  const slotTitle = (await page.getByRole("list", { name: "Cloud9 Kia picks" }).getByRole("listitem").first().getAttribute("title")) ?? "";
  const firstPick = slotTitle.split(": ")[1] ?? ""; // "pick 7: Champion"
  expect(firstPick).not.toBe("");

  await page.getByRole("button", { name: "Cloud9 Kia won" }).click();
  await page.getByRole("button", { name: "Start game 2" }).click();
  await expect(page.locator("#draft-status")).toContainText("step 1 of 20");

  const locked = page.getByRole("button", { name: `${firstPick}, Locked: picked in game 1` });
  await expect(locked).toBeDisabled();

  // State survives a reload (once every save has landed).
  await expect(page.locator("#save-state")).toHaveText("All saved");
  await page.reload();
  await expect(page.getByRole("button", { name: /^Game 1/ })).toContainText("(W)");
  await expect(page.locator("#draft-status")).toContainText("step 1 of 20");
  await expect(page.getByRole("button", { name: `${firstPick}, Locked: picked in game 1` })).toBeDisabled();

  // Undo walks back across the game boundary.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator("#draft-status")).toContainText("won by Cloud9 Kia");
});

test("a stale or doubled submit is rejected, not recorded twice", async ({ request }) => {
  const teams = await request.get("/api/scenarios");
  expect(teams.ok()).toBeTruthy();
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 3, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  expect(created.status()).toBe(201);
  const { meta } = (await created.json()) as { meta: { id: string } };
  const health = await (await request.get("/api/health")).json();
  expect(health.ok).toBe(true);

  const champion = "eaea6b00-a13f-3241-a356-04d7882fb128"; // present in the GRID champion list
  const first = await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 1, seq: 1, championId: champion } });
  expect(first.status()).toBe(200);
  const again = await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 1, seq: 1, championId: champion } });
  expect(again.status()).toBe(409);
  const view = await (await request.get(`/api/scenarios/${meta.id}`)).json();
  expect(view.series.games[0].actions).toHaveLength(1);
});

test("keyboard: Cmd+K search, Enter locks, Backspace undoes, digits switch games", async ({ page, request }) => {
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 3, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  const { meta } = (await created.json()) as { meta: { id: string } };
  await page.goto(`/war-room/${meta.id}`);
  const status = page.locator("#draft-status");
  await expect(status).toContainText("step 1 of 20");
  await page.locator("html[data-war-room-ready]").waitFor({ state: "attached" });

  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("searchbox", { name: /Search champions/ });
  await expect(search).toBeFocused();
  await search.fill("azir");
  await page.keyboard.press("Enter");
  await expect(status).toContainText("step 2 of 20");
  await expect(page.getByRole("button", { name: "Azir, Banned by Cloud9 Kia this game" })).toBeDisabled();
  // The toast offers Undo for the lock.
  await expect(page.getByRole("status").filter({ hasText: "Banned Azir" })).toBeVisible();

  // Leave the search box (Backspace there edits text), without clicking anything.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Backspace");
  await expect(status).toContainText("step 1 of 20");
  await expect(page.getByRole("button", { name: "Azir, Available" })).toBeEnabled();
});

test("deleting a scenario asks first and names what is lost", async ({ page, request }) => {
  const created = await request.post("/api/scenarios", {
    data: { name: "Delete me", oppTeamId: "47363", bestOf: 1, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  expect(created.status()).toBe(201);
  await page.goto("/scenarios");
  await page.getByRole("button", { name: "Delete Delete me" }).click();
  const dialog = page.getByRole("dialog", { name: /Delete .Delete me./ });
  await expect(dialog).toContainText("can't be undone");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByRole("link", { name: "Delete me" })).toBeVisible();
  await page.getByRole("button", { name: "Delete Delete me" }).click();
  await dialog.getByRole("button", { name: "Delete scenario" }).click();
  await expect(page.getByRole("link", { name: "Delete me" })).toHaveCount(0);
});

test("icons are served locally and unknown ids 404", async ({ request }) => {
  const missing = await request.get("/api/icons/not-a-champion");
  expect(missing.status()).toBe(404);
  const traversal = await request.get("/api/icons/..%2F..%2Fgrid.sqlite");
  expect(traversal.status()).toBe(404);
});

test("a full game 1 draft can be locked by keyboard alone", async ({ page, request }) => {
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 1, fearlessMode: "hard", ourSide: "red", firstPick: "them" },
  });
  const { meta } = (await created.json()) as { meta: { id: string } };
  await page.goto(`/war-room/${meta.id}`);
  await page.locator("html[data-war-room-ready]").waitFor({ state: "attached" });
  const status = page.locator("#draft-status");
  await page.keyboard.press("ControlOrMeta+k");
  // Type as fast as possible: 20 Enters without waiting. None may be dropped or doubled.
  for (let step = 1; step <= 20; step += 1) await page.keyboard.press("Enter");
  await expect(status).toContainText("draft complete");
  // The board updates at once; saves finish behind it. Reload only once they have.
  await expect(page.locator("#save-state")).toHaveText("All saved");
  await page.reload();
  await expect(page.locator("#draft-status")).toContainText("draft complete");
  const saved = await (await request.get(`/api/scenarios/${meta.id}`)).json();
  expect(saved.series.games[0].actions.map((a: { seq: number }) => a.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  await page.locator("html[data-war-room-ready]").waitFor({ state: "attached" });
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus-visible")).toHaveCount(1);
});

test("replaying Cloud9 Kia's longest 2026 series reproduces every recorded pick and ban", async ({ request }) => {
  const grid = new Database(path.resolve(process.env.BURN_DATA_DIR ?? path.join(process.cwd(), "..", ".data"), "grid.sqlite"), {
    readonly: true,
  });
  const series = grid
    .prepare(
      `SELECT s.id FROM series s JOIN game g ON g.series_id = s.id
       WHERE '47351' IN (s.team1_id, s.team2_id) AND s.event LIKE '%2026%'
       GROUP BY s.id ORDER BY COUNT(*) DESC, s.scheduled_start DESC LIMIT 1`,
    )
    .get() as { id: string };
  const recorded = grid
    .prepare(
      `SELECT g.game_number AS game, d.seq, d.kind, CASE WHEN d.team_id = '47351' THEN 'us' ELSE 'them' END AS team,
              d.champion_id AS championId
       FROM draft_action d JOIN game g ON g.id = d.game_id WHERE g.series_id = ? ORDER BY g.game_number, d.seq`,
    )
    .all(series.id);
  grid.close();

  const res = await request.post("/api/replay", { data: { seriesId: series.id } });
  expect(res.status()).toBe(201);
  const view = (await res.json()) as {
    series: { games: { gameNumber: number; actions: { seq: number; kind: string; team: string; championId: string }[] }[] };
  };
  const onBoard = view.series.games.flatMap((g) => g.actions.map((a) => ({ game: g.gameNumber, ...a })));
  expect(onBoard).toEqual(recorded);
  expect(onBoard.length).toBe(100); // 5 games x 20 actions
});

test("hard Fearless holds at the API: a repeat pick in game 2 is a 409 and writes nothing", async ({ request }) => {
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 3, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  const { meta } = (await created.json()) as { meta: { id: string } };
  const grid = new Database(path.resolve(process.env.BURN_DATA_DIR ?? path.join(process.cwd(), "..", ".data"), "grid.sqlite"), {
    readonly: true,
  });
  const ids = (grid.prepare("SELECT id FROM champion ORDER BY id LIMIT 20").all() as { id: string }[]).map((r) => r.id);
  grid.close();
  for (const [i, championId] of ids.entries()) {
    const r = await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 1, seq: i + 1, championId } });
    expect(r.status()).toBe(200);
  }
  expect((await request.post(`/api/scenarios/${meta.id}/winner`, { data: { gameNumber: 1, winner: "us" } })).status()).toBe(200);
  expect(
    (await request.post(`/api/scenarios/${meta.id}/games`, { data: { gameNumber: 2, ourSide: "red", firstPick: "them" } })).status(),
  ).toBe(201);
  const pickedInGame1 = ids[6] ?? ""; // seq 7, our first pick
  const repeat = await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 2, seq: 1, championId: pickedInGame1 } });
  expect(repeat.status()).toBe(409);
  expect((await repeat.json()).error).toBe("fearless_locked");
  const bannedInGame1 = ids[0] ?? "";
  const reban = await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 2, seq: 1, championId: bannedInGame1 } });
  expect(reban.status()).toBe(200);
  const view = await (await request.get(`/api/scenarios/${meta.id}`)).json();
  expect(view.series.games[1].actions).toHaveLength(1);
});

test("scenario lists page with a stable cursor", async ({ request }) => {
  for (let i = 0; i < 3; i += 1) {
    await request.post("/api/scenarios", {
      data: { name: `Page ${i}`, oppTeamId: "47363", bestOf: 1, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
    });
  }
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    const url: string = `/api/scenarios?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const body = (await (await request.get(url)).json()) as { scenarios: { id: string }[]; nextCursor: string | null };
    expect(body.scenarios.length).toBeLessThanOrEqual(2);
    for (const s of body.scenarios) {
      expect(seen.has(s.id)).toBe(false);
      seen.add(s.id);
    }
    cursor = body.nextCursor;
    if (!cursor) break;
  }
  const health = await (await request.get("/api/health")).json();
  expect(seen.size).toBe(health.scenarios);
  expect((await request.get("/api/scenarios?limit=5000")).status()).toBe(400);
});

test("clicking a Fearless-locked champion does nothing and says why", async ({ page, request }) => {
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 3, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  const { meta } = (await created.json()) as { meta: { id: string } };
  const grid = new Database(path.resolve(process.env.BURN_DATA_DIR ?? path.join(process.cwd(), "..", ".data"), "grid.sqlite"), {
    readonly: true,
  });
  const champs = grid.prepare("SELECT id, name FROM champion ORDER BY id LIMIT 20").all() as { id: string; name: string }[];
  grid.close();
  for (const [i, c] of champs.entries()) {
    await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 1, seq: i + 1, championId: c.id } });
  }
  await request.post(`/api/scenarios/${meta.id}/winner`, { data: { gameNumber: 1, winner: "them" } });
  await request.post(`/api/scenarios/${meta.id}/games`, { data: { gameNumber: 2, ourSide: "blue", firstPick: "us" } });

  await page.goto(`/war-room/${meta.id}`);
  await expect(page.locator("[data-war-room-ready]")).toBeAttached();
  const picked = champs[6]?.name ?? "";
  const tile = page.getByRole("button", { name: `${picked}, Locked: picked in game 1` });
  await expect(tile).toBeDisabled();
  await expect(tile).toHaveAttribute("title", `${picked}: Locked: picked in game 1`);
  await tile.click({ force: true });
  await expect(page.locator("#draft-status")).toContainText("step 1 of 20");
  const view = await (await request.get(`/api/scenarios/${meta.id}`)).json();
  expect(view.series.games[1].actions).toHaveLength(0);
});

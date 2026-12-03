import { type Page, expect, test } from "@playwright/test";

/** The core loop, from a cold start: requires `make ingest` to have built grid.sqlite. */

const OPPONENT = "Team Liquid Alienware";

async function lockNext(page: Page, expectAfter: RegExp) {
  await page.getByRole("button", { name: /, Available$/ }).first().click();
  await expect(page.getByRole("status").filter({ hasText: /Game \d/ })).toHaveText(expectAfter);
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
  await expect(page.getByRole("status").filter({ hasText: /Game 1/ })).toContainText("step 1 of 20");

  for (let step = 2; step <= 20; step += 1) {
    await lockNext(page, new RegExp(`step ${step} of 20`));
  }
  await lockNext(page, /draft complete/);

  // The champion picked at step 7 (our first pick, red side).
  const firstPick = (await page.getByRole("list", { name: "Cloud9 Kia picks" }).getByRole("listitem").first().getAttribute("title")) ?? "";
  expect(firstPick).not.toBe("");

  await page.getByRole("button", { name: "Cloud9 Kia won" }).click();
  await page.getByRole("button", { name: "Start game 2" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Game 2/ })).toContainText("step 1 of 20");

  const locked = page.getByRole("button", { name: `${firstPick}, Locked: picked in game 1` });
  await expect(locked).toBeDisabled();

  // State survives a reload.
  await page.reload();
  await expect(page.getByRole("button", { name: /^Game 1/ })).toContainText("(W)");
  await expect(page.getByRole("status").filter({ hasText: /Game 2/ })).toContainText("step 1 of 20");
  await expect(page.getByRole("button", { name: `${firstPick}, Locked: picked in game 1` })).toBeDisabled();

  // Undo walks back across the game boundary.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /Game 1/ })).toContainText("won by Cloud9 Kia");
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

import { expect, test } from "@playwright/test";

/**
 * Failure path: the app started before `make ingest` (BURN_DATA_DIR has no grid.sqlite).
 * Every screen explains what to run; the API answers 503 no_data; nothing crashes.
 */

test("pages show the no-data state with the command to run", async ({ page }) => {
  for (const url of ["/scenarios", "/scout", "/replay"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "No match data yet" })).toBeVisible();
    await expect(page.getByText("make ingest").first()).toBeVisible();
  }
});

test("the API reports not ready, but the process is live", async ({ request }) => {
  const live = await request.get("/api/live");
  expect(live.status()).toBe(200);
  const health = await request.get("/api/health");
  expect(health.status()).toBe(503);
  expect((await health.json()).error).toBe("no_data");
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 3, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  expect(created.status()).toBe(503);
  const body = JSON.stringify(await created.json());
  expect(body).not.toMatch(/SQLITE|at \w+ \(/);
});

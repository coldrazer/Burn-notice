import { expect, test } from "@playwright/test";

/** Phase 6: hostile requests against the local server. */

const body = { oppTeamId: "47363", bestOf: 1, fearlessMode: "hard", ourSide: "blue", firstPick: "us" };

test("DNS rebinding: a foreign Host header is refused", async ({ request }) => {
  const res = await request.get("/api/health", { headers: { Host: "evil.example:3100" } });
  expect(res.status()).toBe(421);
  const page = await request.get("/scenarios", { headers: { Host: "attacker.test" } });
  expect(page.status()).toBe(421);
});

test("CSRF: cross-site writes are refused and write nothing", async ({ request }) => {
  const before = (await (await request.get("/api/health")).json()).scenarios as number;
  const origin = await request.post("/api/scenarios", { data: body, headers: { Origin: "https://evil.example" } });
  expect(origin.status()).toBe(403);
  const site = await request.post("/api/scenarios", { data: body, headers: { "Sec-Fetch-Site": "cross-site" } });
  expect(site.status()).toBe(403);
  // A no-cors form post: text/plain body, no preflight.
  const plain = await request.post("/api/scenarios", { data: JSON.stringify(body), headers: { "Content-Type": "text/plain" } });
  expect(plain.status()).toBe(415);
  const form = await request.post("/api/scenarios", { form: { oppTeamId: "47363" } });
  expect(form.status()).toBe(415);
  const after = (await (await request.get("/api/health")).json()).scenarios as number;
  expect(after).toBe(before);
});

test("same-origin JSON writes still work", async ({ request, baseURL }) => {
  const res = await request.post("/api/scenarios", { data: body, headers: { Origin: baseURL ?? "" } });
  expect(res.status()).toBe(201);
});

test("bodies are capped and unknown fields rejected", async ({ request }) => {
  const big = await request.post("/api/scenarios", { data: { ...body, name: "x".repeat(20_000) } });
  expect(big.status()).toBe(413);
  const extra = await request.post("/api/scenarios", { data: { ...body, admin: true } });
  expect(extra.status()).toBe(400);
  const longName = await request.post("/api/scenarios", { data: { ...body, name: "x".repeat(81) } });
  expect(longName.status()).toBe(400);
  const badBestOf = await request.post("/api/scenarios", { data: { ...body, bestOf: 7 } });
  expect(badBestOf.status()).toBe(400);
  const sqlish = await request.get("/api/scenarios?cursor=' OR 1=1 --");
  expect(sqlish.status()).toBe(400);
});

test("security headers are set and errors don't leak internals", async ({ request }) => {
  const res = await request.get("/scenarios");
  const h = res.headers();
  expect(h["content-security-policy"]).toContain("default-src 'self'");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["content-security-policy"]).not.toContain("unsafe-eval");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["referrer-policy"]).toBe("no-referrer");
  expect(h["x-powered-by"]).toBeUndefined();
  const bad = await request.post("/api/scenarios/00000000-0000-4000-8000-000000000000/actions", {
    data: { gameNumber: 1, seq: 1, championId: "x" },
  });
  expect(bad.status()).toBe(404);
  expect(await bad.text()).not.toMatch(/at .*\.(ts|js):\d+|SqliteError|node_modules/);
});

test("the War Room runs under the CSP with no violations", async ({ page, request }) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") violations.push(m.text());
  });
  const created = await request.post("/api/scenarios", { data: body });
  const { meta } = (await created.json()) as { meta: { id: string } };
  await page.goto(`/war-room/${meta.id}`);
  await page.locator("html[data-war-room-ready]").waitFor({ state: "attached" });
  await page.getByRole("button", { name: /, Available$/ }).first().click();
  await expect(page.locator("#draft-status")).toContainText("step 2 of 20");
  expect(violations.filter((v) => /Content Security Policy|Refused to/i.test(v))).toEqual([]);
});

test("missing scenarios and teams answer 404 with a way back", async ({ page, request }) => {
  for (const url of ["/war-room/00000000-0000-4000-8000-000000000000", "/sheet/not-a-uuid", "/scout/99999999", "/nope"]) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(404);
  }
  await page.goto("/war-room/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  await page.getByRole("link", { name: "Go to scenarios" }).click();
  await expect(page).toHaveURL(/\/scenarios$/);
});

test("undo from a stale view is refused and changes nothing", async ({ request }) => {
  const created = await request.post("/api/scenarios", {
    data: { oppTeamId: "47363", bestOf: 3, fearlessMode: "hard", ourSide: "blue", firstPick: "us" },
  });
  const { meta } = (await created.json()) as { meta: { id: string } };
  const champion = "eaea6b00-a13f-3241-a356-04d7882fb128"; // present in the GRID champion list
  const locked = await request.post(`/api/scenarios/${meta.id}/actions`, { data: { gameNumber: 1, seq: 1, championId: champion } });
  expect(locked.status()).toBe(200);
  const stale = await request.post(`/api/scenarios/${meta.id}/undo`, {
    data: { expect: { gameNumber: 1, actions: 0, winner: null } },
  });
  expect(stale.status()).toBe(409);
  const view = await (await request.get(`/api/scenarios/${meta.id}`)).json();
  expect(view.series.games[0].actions).toHaveLength(1);
  const fresh = await request.post(`/api/scenarios/${meta.id}/undo`, {
    data: { expect: { gameNumber: 1, actions: 1, winner: null } },
  });
  expect(fresh.status()).toBe(200);
  const missing = await request.post(`/api/scenarios/${meta.id}/undo`, { data: {} });
  expect(missing.status()).toBe(400);
});

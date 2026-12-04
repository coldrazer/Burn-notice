import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3100);
// A throwaway scenario database for each run; match data comes from the real grid.sqlite.
const runDir = path.join(os.tmpdir(), `burn-e2e-${process.pid}`);
const appDb = path.join(runDir, "app.sqlite");
// A second server with an empty data dir exercises the "started before make ingest" path.
const emptyDataDir = path.join(runDir, "empty-data");
fs.mkdirSync(emptyDataDir, { recursive: true });

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    launchOptions: process.env.PW_CHROME_PATH ? { executablePath: process.env.PW_CHROME_PATH } : {},
  },
  projects: [
    { name: "app", testIgnore: /nodata\.spec\.ts/ },
    { name: "no-data", testMatch: /nodata\.spec\.ts/, use: { baseURL: `http://127.0.0.1:${port + 1}` } },
  ],
  webServer: [
    {
      command: `npx next start -H 127.0.0.1 -p ${port}`,
      url: `http://127.0.0.1:${port}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { BURN_APP_DB: appDb },
    },
    {
      command: `npx next start -H 127.0.0.1 -p ${port + 1}`,
      url: `http://127.0.0.1:${port + 1}/api/live`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { BURN_DATA_DIR: emptyDataDir, BURN_APP_DB: path.join(emptyDataDir, "app.sqlite") },
    },
  ],
});

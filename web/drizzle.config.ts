import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/server/schema.ts",
  // DRIZZLE_OUT lets scripts/drift-check.ts generate into a scratch copy.
  out: process.env.DRIZZLE_OUT ?? "./drizzle",
  dbCredentials: { url: process.env.BURN_APP_DB ?? "../.data/app.sqlite" },
});

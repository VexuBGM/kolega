import { defineConfig } from "drizzle-kit";

// `pnpm --filter @kolega/server db:generate` прави нова migration от схемата. Не иска база.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});

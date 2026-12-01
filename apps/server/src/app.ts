import type { HealthResponse } from "@kolega/shared";
import { Hono } from "hono";
import { type Db, pingDatabase } from "./db/client.ts";

export function createApp(deps: { db: Db }) {
  const app = new Hono();

  app.get("/api/health", async (c) => {
    try {
      await pingDatabase(deps.db);
    } catch {
      return c.json({ server: "ok", database: "error" } satisfies HealthResponse, 503);
    }
    return c.json({ server: "ok", database: "ok" } satisfies HealthResponse);
  });

  return app;
}

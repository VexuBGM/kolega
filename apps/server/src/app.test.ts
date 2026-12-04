import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { titlesIdle } from "./chat/titles.ts";
import { loadConfig } from "./config.ts";
import { type Database, migrateDatabase, openDatabase } from "./db/client.ts";
import { startServer } from "./server.ts";

describe("GET /api/health", () => {
  let database: Database;

  beforeAll(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterAll(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  it("казва, че сървърът и базата отговарят", async () => {
    const response = await createApp({ db: database.db }).request("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ server: "ok", database: "ok" });
  });

  it("връща 503, когато базата не отговаря", async () => {
    const broken = await openDatabase("pglite://memory");
    await broken.close();
    const response = await createApp({ db: broken.db }).request("/api/health");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ server: "ok", database: "error" });
  });
});

describe("startServer", () => {
  it("пуска базата с migrations и отговаря по HTTP без ключ за AI", async () => {
    const server = await startServer(loadConfig({ PORT: "0", DATABASE_URL: "pglite://memory" }));
    try {
      const response = await fetch(`http://localhost:${server.port}/api/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ server: "ok", database: "ok" });
    } finally {
      await server.close();
    }
  });
});

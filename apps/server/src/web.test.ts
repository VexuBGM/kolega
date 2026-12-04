import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { titlesIdle } from "./chat/titles.ts";
import { loadConfig } from "./config.ts";
import { type Database, migrateDatabase, openDatabase } from "./db/client.ts";
import { startServer } from "./server.ts";

/** Събраното приложение (apps/web/dist) в умален вид. */
function fakeWebBuild(): string {
  const dir = mkdtempSync(join(tmpdir(), "kolega-web-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>KOLEGA</title>");
  writeFileSync(join(dir, "offline.html"), "<!doctype html><title>Няма връзка</title>");
  writeFileSync(join(dir, "sw.js"), "self.addEventListener('fetch', () => {});");
  writeFileSync(join(dir, "manifest.webmanifest"), '{"name":"KOLEGA"}');
  writeFileSync(join(dir, "assets", "index-abc123.js"), "console.log('kolega');");
  return dir;
}

describe("сървърът поднася и приложението (един порт)", () => {
  let database: Database;
  let webDir: string;
  let outside: string;

  beforeAll(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    webDir = fakeWebBuild();
    outside = mkdtempSync(join(tmpdir(), "kolega-outside-"));
    writeFileSync(join(outside, "secret.txt"), "тайна");
  });

  afterAll(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
    rmSync(webDir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  const app = () => createApp({ db: database.db, webDir });

  it("отваря страницата на /", async () => {
    const response = await app().request("/");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("<title>KOLEGA</title>");
  });

  it("дава файловете на приложението с верния вид", async () => {
    const script = await app().request("/assets/index-abc123.js");
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("javascript");
    expect(await script.text()).toContain("kolega");

    const manifest = await app().request("/manifest.webmanifest");
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("content-type")).toContain("application/manifest+json");
  });

  it("файловете с име от съдържанието се пазят дълго, останалите се питат всеки път", async () => {
    const hashed = await app().request("/assets/index-abc123.js");
    expect(hashed.headers.get("cache-control")).toContain("immutable");
    for (const path of ["/", "/sw.js", "/manifest.webmanifest", "/offline.html"]) {
      const response = await app().request(path);
      expect(response.headers.get("cache-control"), path).toBe("no-cache");
    }
  });

  it("страница на приложението без файл (например /komponenti) получава index.html", async () => {
    const response = await app().request("/komponenti");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<title>KOLEGA</title>");
  });

  it("липсващ файл и непознат адрес в /api остават 404, не страница", async () => {
    for (const path of ["/assets/missing.js", "/api/nyama-takova", "/lipsva.png"]) {
      const response = await app().request(path);
      expect(response.status, path).toBe(404);
      expect(await response.text(), path).not.toContain("<title>");
    }
  });

  it("/api/health работи и до приложението", async () => {
    const response = await app().request("/api/health");
    expect(await response.json()).toEqual({ server: "ok", database: "ok" });
  });

  it("не дава файлове извън папката на приложението", async () => {
    const name = basename(outside);
    for (const path of [
      `/../${name}/secret.txt`,
      `/%2e%2e/${name}/secret.txt`,
      `/assets/..%2f..%2f${name}/secret.txt`,
    ]) {
      const response = await app().request(path);
      expect(await response.text(), path).not.toContain("тайна");
    }
  });

  it("без KOLEGA_WEB_DIR сървърът е само API", async () => {
    const response = await createApp({ db: database.db }).request("/");
    expect(response.status).toBe(404);
  });

  it("startServer с KOLEGA_WEB_DIR дава страницата и API-то на един порт", async () => {
    const server = await startServer(
      loadConfig({ PORT: "0", DATABASE_URL: "pglite://memory", KOLEGA_WEB_DIR: webDir }),
    );
    try {
      const page = await fetch(`http://localhost:${server.port}/`);
      expect(await page.text()).toContain("<title>KOLEGA</title>");
      const health = await fetch(`http://localhost:${server.port}/api/health`);
      expect(await health.json()).toEqual({ server: "ok", database: "ok" });
    } finally {
      await server.close();
    }
  });
});

describe("папката за документите", () => {
  it("startServer я създава, ако я няма", async () => {
    const parent = mkdtempSync(join(tmpdir(), "kolega-docs-"));
    const documentsDir = join(parent, "documents");
    const server = await startServer(
      loadConfig({
        PORT: "0",
        DATABASE_URL: "pglite://memory",
        KOLEGA_DOCUMENTS_DIR: documentsDir,
      }),
    );
    try {
      expect(statSync(documentsDir).isDirectory()).toBe(true);
    } finally {
      await server.close();
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

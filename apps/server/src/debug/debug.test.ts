import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { titlesIdle } from "../chat/titles.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds } from "../db/schema.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule } from "../modules/store.ts";
import { enableTraces, listTraces } from "./trace.ts";

describe("адресът за дебъг", () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterEach(async () => {
    enableTraces(false);
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  function appWith(debug: boolean, answers: string[] = []) {
    const models = createModelLayer({
      models: { ...DEFAULT_MODELS, kolega: { provider: "fake", model: "kolega" } },
      providers: { fake: createFakeProvider({ kolega: answers }) },
    });
    return createApp({ db: database.db, models, debug });
  }

  async function say(app: ReturnType<typeof appWith>, text: string) {
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    await response.text();
  }

  it("без дебъг го няма и следа не се пази", async () => {
    const app = appWith(false, ["Здрасти!"]);
    await say(app, "Здравей");

    expect((await app.request("/api/debug/chat")).status).toBe(404);
    expect(listTraces()).toEqual([]);
  });

  it("връща съобщенията, строежите, колегите и какво е получил моделът", async () => {
    enableTraces();
    const app = appWith(true, ["Здрасти!"]);
    await ensureSampleModule(database.db, LOCAL_OWNER);
    await database.db
      .insert(builds)
      .values({ ownerId: LOCAL_OWNER, request: "Колега за разходите.", state: "paused" });
    await app.request("/api/chat");
    await say(app, "Здравей");

    const response = await app.request("/api/debug/chat");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      messages: { role: string; text: string }[];
      builds: { request: string; panelBuilt: boolean }[];
      colleagues: { name: string; specMarkdown: string }[];
      traces: {
        label: string;
        instructions: string;
        messages: { role: string; content: string }[];
        steps: { text: string }[];
      }[];
    };

    expect(body.messages.slice(-2).map((message) => [message.role, message.text])).toEqual([
      ["user", "Здравей"],
      ["assistant", "Здрасти!"],
    ]);
    expect(body.builds).toMatchObject([{ request: "Колега за разходите.", panelBuilt: false }]);
    expect(body.colleagues.map((colleague) => colleague.name)).toEqual(["Треньор"]);
    expect(body.colleagues[0]?.specMarkdown).toContain("# Инструкции");

    expect(body.traces).toHaveLength(1);
    const [trace] = body.traces;
    expect(trace?.label).toBe("kolega");
    expect(trace?.instructions).toContain("Ти си KOLEGA");
    expect(trace?.messages.at(-1)).toEqual({ role: "user", content: "Здравей" });
    expect(trace?.steps).toMatchObject([{ text: "Здрасти!" }]);
  });
});

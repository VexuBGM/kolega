import type { ModelSettingsResponse } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { titlesIdle } from "../chat/titles.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { DEFAULT_MODELS } from "./config.ts";
import { createFakeProvider, type FakeCall } from "./fake.ts";
import { createModelLayer } from "./layer.ts";
import { modelsOf } from "./settings.ts";

/** Моделите по роля в настройките (#67). */
describe("модели по роля в настройките", () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  /** Сървърът е настроен с два фалшиви модела: „първи“ за KOLEGA и „втори“ за останалите. */
  function setup() {
    const calls: FakeCall[] = [];
    const fake = createFakeProvider(
      { first: ["Отговор от първия."], second: ["Отговор от втория."] },
      { calls },
    );
    const models = createModelLayer({
      models: {
        kolega: { provider: "fake", model: "first" },
        colleague: { provider: "fake", model: "second" },
        builder: { provider: "fake", model: "second" },
        codegen: { provider: "fake", model: "second" },
      },
      providers: { fake },
    });
    const app = createApp({ db: database.db, models });
    return { app, models, calls };
  }

  async function choose(app: ReturnType<typeof setup>["app"], role: string, model: string) {
    return app.request(`/api/settings/models/${role}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
  }

  it("показва 4-те роли с текущия модел, препоръчания и възможностите", async () => {
    const { app } = setup();
    const response = await app.request("/api/settings/models");
    expect(response.status).toBe(200);
    const { roles } = (await response.json()) as ModelSettingsResponse;

    expect(roles.map((entry) => entry.role)).toEqual(["kolega", "colleague", "builder", "codegen"]);
    const codegen = roles.find((entry) => entry.role === "codegen");
    expect(codegen?.current).toBe("fake:second");
    expect(codegen?.recommended).toBe(
      `${DEFAULT_MODELS.codegen.provider}:${DEFAULT_MODELS.codegen.model}`,
    );
    expect(codegen?.options).toEqual(
      expect.arrayContaining(["fake:first", "fake:second", codegen?.recommended]),
    );
  });

  it("сменям модела за генериране на код и следващото генериране ползва него", async () => {
    const { app, models } = setup();
    expect((await modelsOf(database.db, models, LOCAL_OWNER)).modelFor("codegen").modelId).toBe(
      "second",
    );

    const response = await choose(app, "codegen", "fake:first");
    expect(response.status).toBe(200);
    const { roles } = (await response.json()) as ModelSettingsResponse;
    expect(roles.find((entry) => entry.role === "codegen")?.current).toBe("fake:first");

    // Генерирането взима модела си оттук: при следващото извикване вече е новият.
    const next = (await modelsOf(database.db, models, LOCAL_OWNER)).modelFor("codegen");
    expect(next.modelId).toBe("first");
    // Другите роли остават както са.
    expect((await modelsOf(database.db, models, LOCAL_OWNER)).modelFor("builder").modelId).toBe(
      "second",
    );
  });

  it("следващият отговор в чата ползва избрания за KOLEGA модел", async () => {
    const { app, calls } = setup();
    expect((await choose(app, "kolega", "fake:second")).status).toBe(200);

    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Здравей" }),
    });
    expect(await response.text()).toContain("Отговор от втория.");
    expect(calls.map((call) => call.modelId)).toEqual(["second"]);
  });

  it("не приема модел извън списъка или непозната роля", async () => {
    const { app } = setup();
    expect((await choose(app, "codegen", "nobody:model")).status).toBe(400);
    expect((await choose(app, "codegen", "")).status).toBe(400);
    expect((await choose(app, "chef", "fake:first")).status).toBe(404);
  });
});

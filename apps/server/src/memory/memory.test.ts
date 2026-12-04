import type { ChatStreamEvent, MemoryResponse } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { HANDOFF_TOOL } from "../chat/colleagues.ts";
import { titlesIdle } from "../chat/titles.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { chatMessages } from "../db/schema.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { REMEMBER_TOOL } from "./agent-memory.ts";
import { addFact } from "./store.ts";

const FINANCES = `---
name: Финанси
description: Пази сметка на разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: сума, type: number, required: true }
---

# Предназначение

- Да знам за какво харча.

# Инструкции

Записвай разходите в левове.
`;

const KNEE = "Има контузия на коляното.";

describe("памет на KOLEGA и на колегите", () => {
  let database: Database;
  let coachId: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    coachId = (await ensureSampleModule(database.db, LOCAL_OWNER)).moduleId;
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  function appWith(answers: { kolega?: FakeReply[]; colleague?: FakeReply[] }) {
    const kolega: FakeCall[] = [];
    const colleague: FakeCall[] = [];
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        colleague: { provider: "colleague", model: "colleague" },
      },
      providers: {
        kolega: createFakeProvider({ kolega: answers.kolega ?? [] }, { calls: kolega }),
        colleague: createFakeProvider({ colleague: answers.colleague ?? [] }, { calls: colleague }),
      },
    });
    const app = createApp({ db: database.db, models });
    return { app, calls: { kolega, colleague } };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function send(app: App, text: string) {
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    expect(response.status).toBe(200);
    const list = (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
    const last = list.at(-1);
    if (last?.type !== "done") {
      throw new Error(`Отговорът не завърши с „done“: ${JSON.stringify(list)}`);
    }
    return last.message;
  }

  async function memory(app: App) {
    const response = await app.request("/api/memory");
    expect(response.status).toBe(200);
    return (await response.json()) as MemoryResponse;
  }

  /** Нов разговор: старите съобщения ги няма, остава само паметта. */
  async function newConversation() {
    await database.db.delete(chatMessages);
  }

  const systemOf = (call: FakeCall | undefined) => String(call?.options.prompt[0]?.content);
  const promptText = (call: FakeCall | undefined) => JSON.stringify(call?.options.prompt.slice(1));
  const toolNames = (call: FakeCall | undefined) =>
    (call?.options.tools ?? []).map((tool) => tool.name);
  const remember = (fact: string) => ({
    toolCalls: [{ toolName: REMEMBER_TOOL, input: { fact } }],
  });

  async function addFinances() {
    return (await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES }))
      .moduleId;
  }

  it("Треньорът запомня контузия, знае я в нов разговор и тя се вижда в настройките му", async () => {
    const { app, calls } = appWith({
      colleague: [remember(KNEE), "Ясно, ще пазим коляното.", "Днес само леко колело."],
    });

    const first = await send(app, "Треньор, имам контузия на коляното");
    expect(first.colleague?.name).toBe("Треньор");
    expect(toolNames(calls.colleague[0])).toContain(REMEMBER_TOOL);

    const saved = await memory(app);
    expect(saved.colleagues).toEqual([
      {
        colleague: { id: coachId, name: "Треньор" },
        facts: [expect.objectContaining({ text: KNEE })],
      },
    ]);
    expect(saved.kolega).toEqual([]);

    await newConversation();
    await send(app, "Треньор, какво да тренирам днес?");

    const call = calls.colleague.at(-1);
    expect(systemOf(call)).toContain(KNEE);
    // Знае го от паметта, не от разговора: в новия разговор контузията не е спомената.
    expect(promptText(call)).not.toContain("контузия");
  });

  it("KOLEGA записва в общата памет и я вижда, а колегите не я виждат", async () => {
    const { app, calls } = appWith({
      kolega: [remember("Казва се Мария."), "Приятно ми е, Мария!"],
      colleague: ["Здрасти!"],
    });

    await send(app, "Казвам се Мария");
    expect((await memory(app)).kolega).toEqual([
      expect.objectContaining({ text: "Казва се Мария." }),
    ]);

    await newConversation();
    const { app: next, calls: later } = appWith({ kolega: ["Здравей, Мария!"] });
    await send(next, "Здравей");
    expect(systemOf(later.kolega[0])).toContain("Казва се Мария.");

    await send(app, "Треньор, здрасти");
    expect(systemOf(calls.colleague.at(-1))).not.toContain("Казва се Мария.");
  });

  it("факт на един колега не влиза в контекста на друг колега, нито при KOLEGA", async () => {
    const financesId = await addFinances();
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, KNEE);
    await addFact(
      database.db,
      { ownerId: LOCAL_OWNER, moduleId: financesId },
      "Плаща наем 800 лв.",
    );
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: null }, "Казва се Мария.");
    const { app, calls } = appWith({
      kolega: [
        "Здрасти!",
        { toolCalls: [{ toolName: HANDOFF_TOOL, input: { colleagues: ["Финанси"] } }] },
      ],
      colleague: ["Тук съм.", "Записвам."],
    });

    await send(app, "KOLEGA, здрасти");
    const kolega = systemOf(calls.kolega[0]);
    expect(kolega).toContain("Казва се Мария.");
    expect(kolega).not.toContain(KNEE);
    expect(kolega).not.toContain("Плаща наем");

    await send(app, "Треньор, тук ли си?");
    const coach = systemOf(calls.colleague[0]);
    expect(coach).toContain(KNEE);
    expect(coach).not.toContain("Плаща наем");

    await send(app, "KOLEGA, дадох 20 лв за кафе");
    const finances = systemOf(calls.colleague[1]);
    expect(finances).toContain("Плаща наем 800 лв.");
    expect(finances).not.toContain(KNEE);
  });

  it("колегата записва само в своята памет", async () => {
    const financesId = await addFinances();
    const { app } = appWith({ colleague: [remember("Пести за кола."), "Записах."] });

    await send(app, "Финанси, пестя за кола");

    const saved = await memory(app);
    const of = (id: string) => saved.colleagues.find((entry) => entry.colleague.id === id)?.facts;
    expect(of(financesId)).toEqual([expect.objectContaining({ text: "Пести за кола." })]);
    expect(of(coachId)).toEqual([]);
    expect(saved.kolega).toEqual([]);
  });

  it("изтрит от настройките факт вече не влиза в контекста", async () => {
    const fact = await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, KNEE);
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, "Бяга сутрин.");
    const { app, calls } = appWith({ colleague: ["Добре."] });

    const response = await app.request(`/api/memory/${fact.id}`, { method: "DELETE" });
    expect(response.status).toBe(204);

    expect((await memory(app)).colleagues[0]?.facts).toEqual([
      expect.objectContaining({ text: "Бяга сутрин." }),
    ]);
    await send(app, "Треньор, какво да тренирам?");
    expect(systemOf(calls.colleague[0])).not.toContain(KNEE);
    expect(systemOf(calls.colleague[0])).toContain("Бяга сутрин.");
  });

  it("триене на несъществуващ или вече изтрит факт връща 404", async () => {
    const fact = await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: null }, KNEE);
    const { app } = appWith({});

    expect((await app.request(`/api/memory/${fact.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await app.request(`/api/memory/${fact.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await app.request("/api/memory/9999", { method: "DELETE" })).status).toBe(404);
  });

  it("факт на друг собственик не се вижда и не се трие", async () => {
    const other = await addFact(database.db, { ownerId: "друг", moduleId: null }, "Чужд факт.");
    const { app } = appWith({});

    expect((await memory(app)).kolega).toEqual([]);
    expect((await app.request(`/api/memory/${other.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("същият факт втори път не се записва пак, а празен факт се връща на модела за поправка", async () => {
    const { app, calls } = appWith({
      colleague: [remember(KNEE), remember(KNEE), remember("   "), "Запомних."],
    });

    await send(app, "Треньор, имам контузия на коляното");

    expect((await memory(app)).colleagues[0]?.facts).toHaveLength(1);
    const results = JSON.stringify(calls.colleague.at(-1)?.options.prompt);
    expect(results).toContain("Невалидни аргументи");
  });
});

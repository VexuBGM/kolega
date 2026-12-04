import type { ChatHistoryResponse, ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { BUILD_TOOL, RESUME_TOOL, UPDATE_TOOL } from "../builder/names.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds, chatMessages } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { addFact } from "../memory/store.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule } from "../modules/store.ts";
import { HANDOFF_TOOL } from "./colleagues.ts";
import { INTRO_MESSAGE } from "./kolega.ts";
import { addMessage } from "./store.ts";
import { titlesIdle } from "./titles.ts";

const TODAY = new Date(2026, 11, 3, 9, 0);
const OLD = "Старото съобщение от вчера.";
const FACT = "Тича сутрин.";

const call = (toolName: string, input: unknown = {}) => ({ toolCalls: [{ toolName, input }] });

/** „Нов разговор“ (#180): празен чат, а старите съобщения остават в базата. */
describe("нов разговор", () => {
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

  function appWith(answers: {
    kolega?: FakeReply[];
    colleague?: FakeReply[];
    builder?: FakeReply[];
  }) {
    const calls = {
      kolega: [] as FakeCall[],
      colleague: [] as FakeCall[],
      builder: [] as FakeCall[],
    };
    const provider = (role: keyof typeof calls) =>
      createFakeProvider({ [role]: answers[role] ?? [] }, { calls: calls[role] });
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        colleague: { provider: "colleague", model: "colleague" },
        builder: { provider: "builder", model: "builder" },
      },
      providers: {
        kolega: provider("kolega"),
        colleague: provider("colleague"),
        builder: provider("builder"),
      },
    });
    return { app: createApp({ db: database.db, models, now: () => TODAY }), calls };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function send(app: App, path: string, text: string): Promise<ChatMessage> {
    const response = await app.request(`${path}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    expect(response.status).toBe(200);
    const events = (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
    const last = events.at(-1);
    if (last?.type !== "done") {
      throw new Error(`Отговорът не завърши с „done“: ${JSON.stringify(events)}`);
    }
    return last.message;
  }

  async function history(app: App, path: string): Promise<ChatMessage[]> {
    const response = await app.request(path);
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  async function startNew(app: App, path: string) {
    const response = await app.request(`${path}/new`, { method: "POST" });
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  const seen = (entry: FakeCall | undefined) => JSON.stringify(entry?.options.prompt ?? null);
  const texts = (messages: ChatMessage[]) => messages.map((message) => message.text);
  const MAIN = "/api/chat";
  const coachChat = () => `/api/chat/kolegi/${coachId}`;

  it("главният чат става празен, старите съобщения остават в базата и не стигат до модела", async () => {
    const { app, calls } = appWith({ kolega: ["Здрасти!", "Добро утро!"] });
    expect(texts(await history(app, MAIN))).toEqual([INTRO_MESSAGE]);
    await send(app, MAIN, OLD);

    expect(await startNew(app, MAIN)).toEqual([]);
    // Празен остава и при ново отваряне: представянето не се записва втори път.
    expect(await history(app, MAIN)).toEqual([]);
    const stored = await database.db.select().from(chatMessages);
    expect(stored.map((row) => row.text)).toEqual([INTRO_MESSAGE, OLD, "Здрасти!"]);

    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: null }, FACT);
    const reply = await send(app, MAIN, "Нов ден.");
    expect(reply.text).toBe("Добро утро!");
    expect(seen(calls.kolega.at(-1))).toContain("Нов ден.");
    expect(seen(calls.kolega.at(-1))).not.toContain(OLD);
    expect(seen(calls.kolega.at(-1))).not.toContain("Здрасти!");
    // Паметта остава.
    expect(seen(calls.kolega.at(-1))).toContain(FACT);
    expect(texts(await history(app, MAIN))).toEqual(["Нов ден.", "Добро утро!"]);
  });

  it("чатът на колега става празен, записите и паметта остават, а главният чат не се пипа", async () => {
    const { app, calls } = appWith({
      kolega: ["Здрасти!"],
      colleague: [
        call("add_record", { type: "тренировка", fields: { дата: "2026-12-02", вид: "бягане" } }),
        "Записах бягането.",
        call("list_records", { type: "тренировка" }),
        "Имаш едно бягане.",
      ],
    });
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, FACT);
    await send(app, MAIN, OLD);
    await send(app, coachChat(), "вчера бягах");

    expect(await startNew(app, coachChat())).toEqual([]);
    expect(await history(app, coachChat())).toEqual([]);
    // Главният чат си остава същият.
    expect(texts(await history(app, MAIN))).toEqual([OLD, "Здрасти!"]);

    await send(app, coachChat(), "Колко тренировки имам?");
    const last = calls.colleague.at(-1);
    expect(seen(last)).not.toContain("вчера бягах");
    expect(seen(last)).toContain(FACT);
    // Записът от стария разговор е при колегата.
    expect(seen(last)).toContain("бягане");
    const entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId });
    expect((await entry.list({ type: "тренировка" })).records).toHaveLength(1);
    expect(texts(await history(app, coachChat()))).toEqual([
      "Колко тренировки имам?",
      "Имаш едно бягане.",
    ]);
  });

  it("недовършеното строене става чернова и продължава от същия въпрос", async () => {
    const QUESTION = "В левове ли харчиш?";
    const { app, calls } = appWith({
      kolega: [
        "Да ти направя ли колега „Финанси“?",
        call(BUILD_TOOL, { request: "Колега за разходите.", name: "Финанси" }),
        call(RESUME_TOOL),
      ],
      builder: [{ ...call(UPDATE_TOOL, { name: "Финанси" }) }, QUESTION, "Ясно, в левове."],
    });
    await history(app, MAIN);
    await send(app, MAIN, "искам колега за разходите");
    await send(app, MAIN, "да");
    expect((await send(app, MAIN, "Средно")).text).toBe(QUESTION);

    expect(await startNew(app, MAIN)).toEqual([]);
    const [draft] = await database.db.select().from(builds);
    expect(draft?.state).toBe("paused");
    expect(draft?.spec).toEqual({ name: "Финанси" });

    const resumed = await send(app, MAIN, "Да довършим колегата за разходите");
    expect(calls.kolega.at(-1)?.options.tools?.map((tool) => tool.name)).toContain(RESUME_TOOL);
    expect(resumed.colleague?.name).toBe(t.builder.name);
    expect(resumed.text).toBe(QUESTION);

    expect((await send(app, MAIN, "В левове")).text).toBe("Ясно, в левове.");
    // Строителят помни целия разговор за строенето, и отпреди новия разговор.
    expect(seen(calls.builder.at(-1))).toContain("Средно");
    expect(seen(calls.builder.at(-1))).toContain("В левове");
  });

  it("новият разговор започва с KOLEGA, дори старият да е бил предаден на колега", async () => {
    const { app, calls } = appWith({
      kolega: [call(HANDOFF_TOOL, { colleagues: ["Треньор"] }), "Здрасти!"],
      colleague: ["Колко км искаш да бягаш?"],
    });
    expect((await send(app, MAIN, "искам да тренирам")).colleague?.id).toBe(coachId);
    await startNew(app, MAIN);
    const reply = await send(app, MAIN, "Здрасти");
    expect(reply.colleague).toBeNull();
    expect(reply.text).toBe("Здрасти!");
    expect(calls.colleague).toHaveLength(1);
  });

  it("нов опит няма какво да опита след нов разговор", async () => {
    const { app } = appWith({ kolega: [] });
    await addMessage(database.db, LOCAL_OWNER, "user", OLD);
    await startNew(app, MAIN);
    const response = await app.request(`${MAIN}/retry`, { method: "POST" });
    expect(response.status).toBe(409);
  });

  it("непознат колега: 404", async () => {
    const { app } = appWith({});
    const response = await app.request("/api/chat/kolegi/nyama/new", { method: "POST" });
    expect(response.status).toBe(404);
  });
});

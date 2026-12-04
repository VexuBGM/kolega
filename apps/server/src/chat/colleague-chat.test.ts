import type { ChatHistoryResponse, ChatStreamEvent } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { addFact } from "../memory/store.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { HANDOFF_TOOL, RETURN_TOOL } from "./colleagues.ts";
import { titlesIdle } from "./titles.ts";

/** Втори колега: Треньорът не бива да стига до записите му. */
const FINANCES = `---
name: Финанси
description: Пази сметка на разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: дата, type: date, required: true }
      - { name: сума, type: number, required: true }
---

# Предназначение

- Да знам за какво харча.

# Инструкции

Записвай разходите в левове.
`;

const TODAY = new Date(2026, 11, 1, 18, 30);

/** Отделният чат на колегата (#67): своя история, общи данни и памет. */
describe("отделен чат на колегата", () => {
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
    const calls: FakeCall[] = [];
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "fake", model: "kolega" },
        colleague: { provider: "fake", model: "colleague" },
      },
      providers: {
        fake: createFakeProvider(
          { kolega: answers.kolega ?? [], colleague: answers.colleague ?? [] },
          { calls },
        ),
      },
    });
    return { app: createApp({ db: database.db, models, now: () => TODAY }), calls };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function send(app: App, path: string, text: string) {
    const response = await app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    expect(response.status).toBe(200);
    return (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
  }

  async function history(app: App, path: string) {
    const response = await app.request(path);
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  const coachChat = () => `/api/chat/kolegi/${coachId}`;
  const listWorkouts = {
    toolCalls: [{ toolName: "list_records", input: { type: "тренировка" } }],
  };

  it("записите от главния чат се виждат в данните, но съобщенията са отделни", async () => {
    const { app, calls } = appWith({
      kolega: [{ toolCalls: [{ toolName: HANDOFF_TOOL, input: { colleagues: ["Треньор"] } }] }],
      colleague: [
        {
          toolCalls: [
            {
              toolName: "add_record",
              input: { type: "тренировка", fields: { дата: "2026-12-01", вид: "бягане" } },
            },
          ],
        },
        "Записах бягането.",
        listWorkouts,
        "Имаш едно бягане днес.",
      ],
    });
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, "Тича сутрин.");

    // Главният чат започва празен за колегата: без представяне и без чужди съобщения.
    expect(await history(app, coachChat())).toEqual([]);

    await send(app, "/api/chat/messages", "днес бягах");
    const main = await history(app, "/api/chat");
    expect(main.map((message) => message.text)).toContain("Записах бягането.");

    const events = await send(app, `${coachChat()}/messages`, "Колко тренировки имам?");
    expect(events.at(-1)).toMatchObject({
      type: "done",
      message: { text: "Имаш едно бягане днес.", colleague: { id: coachId, name: "Треньор" } },
    });

    // Колегата вижда записа от главния чат и общата си памет.
    const coachCall = calls.at(-2);
    const results = JSON.stringify(
      calls
        .at(-1)
        ?.options.prompt.filter((message) => message.role === "tool")
        .flatMap((message) => message.content),
    );
    expect(results).toContain("бягане");
    expect(String(coachCall?.options.prompt[0]?.content)).toContain("Тича сутрин.");
    // Отговаря само колегата: KOLEGA не е викан, а колегата няма как да върне разговора.
    expect(calls.map((call) => call.modelId)).toEqual([
      "kolega",
      "colleague",
      "colleague",
      "colleague",
      "colleague",
    ]);
    const tools = (coachCall?.options.tools ?? []).map((tool) => tool.name);
    expect(tools).not.toContain(RETURN_TOOL);
    expect(tools).not.toContain(HANDOFF_TOOL);
    // Моделът на колегата не вижда съобщенията от главния чат.
    expect(JSON.stringify(coachCall?.options.prompt)).not.toContain("днес бягах");

    // Съобщенията са отделни: всеки чат има само своите.
    const own = await history(app, coachChat());
    expect(own.map((message) => message.text)).toEqual([
      "Колко тренировки имам?",
      "Имаш едно бягане днес.",
    ]);
    const mainAfter = await history(app, "/api/chat");
    expect(mainAfter.map((message) => message.text)).toEqual(main.map((message) => message.text));
  });

  it("запис от отделния чат се вижда в общите данни на колегата", async () => {
    const { app } = appWith({
      colleague: [
        {
          toolCalls: [
            {
              toolName: "add_record",
              input: { type: "тренировка", fields: { дата: "2026-12-01", вид: "плуване" } },
            },
          ],
        },
        "Записах плуването.",
      ],
    });
    await send(app, `${coachChat()}/messages`, "плувах днес");
    const entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId });
    const { records } = await entry.list({ type: "тренировка" });
    expect(records.map((record) => record.fields.вид)).toEqual(["плуване"]);
  });

  it("отделният чат не дава достъп до записите на друг колега", async () => {
    const { moduleId: financesId } = await loadModuleSpec(database.db, {
      ownerId: LOCAL_OWNER,
      markdown: FINANCES,
    });
    const money = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: financesId });
    const expense = await money.add(
      { type: "разход", fields: { дата: "2026-12-01", сума: 4242 } },
      "user",
    );
    const { app, calls } = appWith({
      colleague: [
        {
          toolCalls: [
            { toolName: "list_records", input: { type: "разход" } },
            { toolName: "update_record", input: { id: expense.id, fields: { сума: 1 } } },
          ],
        },
        "Нямам такива записи.",
      ],
    });

    await send(app, `${coachChat()}/messages`, "Колко похарчих?");

    // Треньорът не вижда записите на Финанси и не може да промени чужд запис.
    const results = JSON.stringify(
      calls
        .at(-1)
        ?.options.prompt.filter((message) => message.role === "tool")
        .flatMap((message) => message.content),
    );
    expect(results).not.toContain("4242");
    expect(results).toContain("Няма такъв запис");
    expect((await money.get(expense.id)).fields).toMatchObject({ сума: 4242 });
  });

  it("непознат колега или колега в кошчето няма чат", async () => {
    const { app } = appWith({});
    expect((await app.request("/api/chat/kolegi/няма-го")).status).toBe(404);
    await app.request("/api/trash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ moduleId: coachId }),
    });
    expect((await app.request(coachChat())).status).toBe(404);
    const response = await app.request(`${coachChat()}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Ей" }),
    });
    expect(response.status).toBe(404);
  });
});

import { randomUUID } from "node:crypto";
import type { ChatStreamEvent, ModulesResponse, TrashResponse } from "@kolega/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { HANDOFF_TOOL } from "../chat/colleagues.ts";
import { addMessage } from "../chat/store.ts";
import { titlesIdle } from "../chat/titles.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import {
  chatMessages,
  memoryFacts,
  modules,
  moduleVersions,
  proposals,
  recordChanges,
  records,
} from "../db/schema.ts";
import { addFact, listFacts } from "../memory/store.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import {
  currentSpec,
  ensureSampleModule,
  listCatalogue,
  loadModuleSpec,
  sampleSpecMarkdown,
} from "./store.ts";
import { purgeTrash, TRASH_DAYS } from "./trash.ts";

/** Втори колега за тестовете с кошчето. */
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

const DAY_MS = 24 * 60 * 60 * 1000;
const DELETED = new Date(2026, 11, 1, 12, 0);
const daysAfter = (days: number) => new Date(DELETED.getTime() + days * DAY_MS);

/** Кошчето за колеги (#67). */
describe("кошче за колеги", () => {
  let database: Database;
  let coachId: string;
  /** Часовникът на приложението: тестовете го местят напред. */
  let now: Date;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    coachId = (await ensureSampleModule(database.db, LOCAL_OWNER)).moduleId;
    now = DELETED;
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  const scope = () => ({ ownerId: LOCAL_OWNER, moduleId: coachId });

  /** Треньорът с данни: тренировка, факт в паметта, втора версия и съобщения в двата чата. */
  async function fillCoach() {
    const entry = await openDataEntry(database.db, scope());
    const workout = await entry.add(
      { type: "тренировка", fields: { дата: "2026-11-30", вид: "бягане", километри: 5 } },
      "colleague",
    );
    await addFact(database.db, scope(), "Тича сутрин.");
    await database.db.insert(moduleVersions).values({
      id: randomUUID(),
      ownerId: LOCAL_OWNER,
      moduleId: coachId,
      version: 2,
      specMarkdown: sampleSpecMarkdown(),
    });
    await database.db.update(modules).set({ currentVersion: 2 }).where(eq(modules.id, coachId));
    await addMessage(database.db, LOCAL_OWNER, "assistant", "Записах.", {
      colleague: { id: coachId, name: "" },
    });
    await addMessage(database.db, LOCAL_OWNER, "user", "Колко бягах?", { chat: coachId });
    return { workoutId: workout.id };
  }

  function appWith(kolega: FakeCall[] = []) {
    const models = createModelLayer({
      models: { ...DEFAULT_MODELS, kolega: { provider: "fake", model: "kolega" } },
      providers: {
        fake: createFakeProvider(
          {
            kolega: [
              (call) => {
                const tools = (call.tools ?? []).map((tool) => tool.name);
                return tools.includes(HANDOFF_TOOL)
                  ? { toolCalls: [{ toolName: HANDOFF_TOOL, input: { colleagues: ["Треньор"] } }] }
                  : "Няма на кого да предам.";
              },
            ],
          },
          { calls: kolega },
        ),
      },
    });
    return createApp({ db: database.db, models, now: () => now });
  }

  type App = ReturnType<typeof appWith>;

  const post = (app: App, path: string, body?: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function catalogueNames(app: App) {
    const { modules: list } = (await (await app.request("/api/modules")).json()) as ModulesResponse;
    return list.map((entry) => entry.name);
  }

  async function trash(app: App) {
    return ((await (await app.request("/api/trash")).json()) as TrashResponse).modules;
  }

  it("изтритият колега изчезва от каталога и KOLEGA не предава към него", async () => {
    const app = appWith();
    expect(await catalogueNames(app)).toEqual(["Треньор"]);

    expect((await post(app, "/api/trash", { moduleId: coachId })).status).toBe(204);

    expect(await catalogueNames(app)).toEqual([]);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);
    expect((await app.request(`/api/modules/${coachId}`)).status).toBe(404);
    expect(await trash(app)).toEqual([
      {
        id: coachId,
        name: "Треньор",
        deletedAt: DELETED.toISOString(),
        purgeAt: daysAfter(TRASH_DAYS).toISOString(),
      },
    ]);

    // KOLEGA не получава tool за предаване: няма към кого.
    const calls: FakeCall[] = [];
    const response = await post(appWith(calls), "/api/chat/messages", {
      text: "Треньор, днес бягах 5 км",
    });
    const events = (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
    expect(events.at(-1)).toMatchObject({
      type: "done",
      message: { text: "Няма на кого да предам.", colleague: null },
    });
    expect(calls).toHaveLength(1);
    expect((calls[0]?.options.tools ?? []).map((tool) => tool.name)).not.toContain(HANDOFF_TOOL);
  });

  it("връщам колегата от кошчето и записите, паметта и версиите му са на място", async () => {
    const app = appWith();
    const { workoutId } = await fillCoach();
    await post(app, "/api/trash", { moduleId: coachId });

    expect((await post(app, `/api/trash/${coachId}/restore`)).status).toBe(204);

    expect(await catalogueNames(app)).toEqual(["Треньор"]);
    expect(await trash(app)).toEqual([]);
    const entry = await openDataEntry(database.db, scope());
    expect((await entry.get(workoutId)).fields).toMatchObject({ вид: "бягане", километри: 5 });
    expect((await listFacts(database.db, scope())).map((fact) => fact.text)).toEqual([
      "Тича сутрин.",
    ]);
    expect((await currentSpec(database.db, scope()))?.version).toBe(2);
    expect(
      await database.db.select().from(moduleVersions).where(eq(moduleVersions.moduleId, coachId)),
    ).toHaveLength(2);
  });

  it("не трие и не връща непознат колега", async () => {
    const app = appWith();
    expect((await post(app, "/api/trash", { moduleId: "няма-го" })).status).toBe(404);
    expect((await post(app, "/api/trash/няма-го/restore")).status).toBe(404);
    expect((await post(app, `/api/trash/${coachId}/restore`)).status).toBe(404);
    expect((await post(app, "/api/trash", {})).status).toBe(400);
  });

  /** Втори колега с данни навсякъде: чистенето на Треньора не бива да ги пипне. */
  async function fillFinances() {
    const { moduleId } = await loadModuleSpec(database.db, {
      ownerId: LOCAL_OWNER,
      markdown: FINANCES,
    });
    const money = { ownerId: LOCAL_OWNER, moduleId };
    const entry = await openDataEntry(database.db, money);
    const expense = await entry.add(
      { type: "разход", fields: { дата: "2026-11-30", сума: 12 } },
      "colleague",
    );
    await entry.update(expense.id, { fields: { сума: 15 } }, "user");
    await addFact(database.db, money, "Спестява за колело.");
    await database.db.insert(moduleVersions).values({
      id: randomUUID(),
      ownerId: LOCAL_OWNER,
      moduleId,
      version: 2,
      specMarkdown: FINANCES,
    });
    await database.db.update(modules).set({ currentVersion: 2 }).where(eq(modules.id, moduleId));
    await addMessage(database.db, LOCAL_OWNER, "assistant", "Записах 12 лв.", {
      colleague: { id: moduleId, name: "" },
    });
    await addMessage(database.db, LOCAL_OWNER, "user", "Колко похарчих?", { chat: moduleId });
    return { moduleId, expenseId: expense.id };
  }

  it("колега, стоял над 30 дни в кошчето, се трие завинаги заедно с данните си", async () => {
    const app = appWith();
    await fillCoach();
    const finances = await fillFinances();
    // Общата памет на KOLEGA и съобщенията на потребителя в главния чат остават.
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: null }, "Казва се Мария.");
    await addMessage(database.db, LOCAL_OWNER, "user", "Ей");
    // Предложения от и към Треньора (#66) се трият с него.
    const proposal = (from: string, to: string) => ({
      ownerId: LOCAL_OWNER,
      fromModuleId: from,
      toModuleId: to,
      type: "разход",
      fields: { сума: 5 },
    });
    await database.db
      .insert(proposals)
      .values([proposal(coachId, finances.moduleId), proposal(finances.moduleId, coachId)]);
    await post(app, "/api/trash", { moduleId: coachId });

    // На 30-ия ден още е в кошчето.
    now = daysAfter(TRASH_DAYS);
    expect(await trash(app)).toHaveLength(1);
    expect(await database.db.select().from(records)).toHaveLength(2);
    expect(await database.db.select().from(proposals)).toHaveLength(2);

    now = daysAfter(TRASH_DAYS + 1);
    expect(await trash(app)).toEqual([]);
    expect((await post(app, `/api/trash/${coachId}/restore`)).status).toBe(404);

    // От Треньора не остава нищо.
    const owners = async (table: typeof records | typeof recordChanges | typeof moduleVersions) =>
      (await database.db.select({ moduleId: table.moduleId }).from(table)).map(
        (row) => row.moduleId,
      );
    expect((await database.db.select().from(modules)).map((row) => row.id)).toEqual([
      finances.moduleId,
    ]);
    expect(await owners(moduleVersions)).toEqual([finances.moduleId, finances.moduleId]);
    expect(await owners(records)).toEqual([finances.moduleId]);
    expect(await owners(recordChanges)).toEqual([finances.moduleId, finances.moduleId]);
    expect(await database.db.select().from(proposals)).toEqual([]);

    // Финанси е непокътнат: записът с историята, паметта, версията и двата чата.
    const money = { ownerId: LOCAL_OWNER, moduleId: finances.moduleId };
    const entry = await openDataEntry(database.db, money);
    expect((await entry.get(finances.expenseId)).fields).toMatchObject({ сума: 15 });
    expect((await entry.history(finances.expenseId)).map((change) => change.action)).toEqual([
      "create",
      "update",
    ]);
    expect((await currentSpec(database.db, money))?.version).toBe(2);
    expect(await listFacts(database.db, money)).toMatchObject([{ text: "Спестява за колело." }]);
    expect((await database.db.select().from(memoryFacts)).map((fact) => fact.text).sort()).toEqual([
      "Казва се Мария.",
      "Спестява за колело.",
    ]);
    expect(
      (await database.db.select().from(chatMessages)).map((message) => message.text).sort(),
    ).toEqual(["Ей", "Записах 12 лв.", "Колко похарчих?"]);
  });

  it("чистенето не пипа колеги извън кошчето или с неизтекъл срок", async () => {
    await fillCoach();
    expect(await purgeTrash(database.db, daysAfter(365))).toBe(0);
    expect(await database.db.select().from(records)).toHaveLength(1);
  });
});

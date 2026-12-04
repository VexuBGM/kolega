import type { PanelListResult, PanelRecord, PanelToolResponse } from "@kolega/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DataError, openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { loadModuleSpec, sampleSpecMarkdown } from "../modules/store.ts";
import { createPanelLimiter, PANEL_MAX_RECORD_BYTES } from "./limits.ts";
import { callPanelTool } from "./tools.ts";

const FINANCE = `---
name: Финанси
description: Следи разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: сума, type: number, required: true }
      - { name: бележка, type: text }
---

# Предназначение

Да знам къде отиват парите ми.
`;

let database: Database;

beforeAll(async () => {
  database = await openDatabase("pglite://memory");
  await migrateDatabase(database);
});

afterAll(async () => {
  await database.close();
});

async function newModule(markdown = sampleSpecMarkdown()) {
  const { moduleId } = await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown });
  const scope = { ownerId: LOCAL_OWNER, moduleId };
  return { scope, entry: await openDataEntry(database.db, scope) };
}

function resultOf<Result>(body: PanelToolResponse): Result {
  if (!body.ok) {
    throw new Error(body.error.message);
  }
  return body.result as Result;
}

function errorOf(body: PanelToolResponse) {
  if (body.ok) {
    throw new Error("Очаквах общият вход да откаже.");
  }
  return body.error;
}

const workout = { дата: "2026-11-30", вид: "бягане", километри: 5 };

describe("действията на панела", () => {
  it("панелът чете целта, която колегата е записал като запис от тип goal", async () => {
    const { scope, entry } = await newModule();
    await entry.add(
      { type: "goal", fields: { name: "3 бягания седмично", status: "active" } },
      "colleague",
    );

    const reply = await callPanelTool(database.db, scope, {
      name: "records_list",
      arguments: { type: "goal", where: { status: "active" } },
    });
    expect(reply.status).toBe(200);
    const list = resultOf<PanelListResult>(JSON.parse(JSON.stringify(reply.body)));
    expect(list.records.map((record) => record.fields.name)).toEqual(["3 бягания седмично"]);
  });

  it("records_list връща записите на колегата от базата", async () => {
    const { scope, entry } = await newModule();
    await entry.add({ type: "тренировка", fields: workout }, "colleague");

    const reply = await callPanelTool(database.db, scope, {
      name: "records_list",
      arguments: { type: "тренировка", aggregate: "километри" },
    });
    expect(reply.status).toBe(200);
    const list = resultOf<PanelListResult>(JSON.parse(JSON.stringify(reply.body)));
    expect(list.count).toBe(1);
    expect(list.sum).toBe(5);
    expect(list.records[0]?.fields).toEqual(workout);
    expect(list.records[0]?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("records_add добавя запис с автор „панел“", async () => {
    const { scope, entry } = await newModule();
    const reply = await callPanelTool(database.db, scope, {
      name: "records_add",
      arguments: { type: "тренировка", fields: workout },
    });
    expect(reply.status).toBe(200);
    const added = resultOf<PanelRecord>(reply.body);

    expect((await entry.get(added.id)).fields).toEqual(workout);
    const history = await entry.history(added.id);
    expect(history.map((change) => [change.action, change.author])).toEqual([["create", "panel"]]);
  });

  it("невалиден запис се отказва със същата проверка като при входа за данните", async () => {
    const { scope, entry } = await newModule();
    const invalid = { type: "тренировка", fields: { дата: "вчера", километри: "пет" } };

    const direct = await entry.add(invalid, "colleague").catch((error: unknown) => error);
    expect(direct).toBeInstanceOf(DataError);

    const reply = await callPanelTool(database.db, scope, {
      name: "records_add",
      arguments: invalid,
    });
    expect(reply.status).toBe(422);
    const error = errorOf(reply.body);
    expect(error.code).toBe("invalid_record");
    expect(error.issues).toEqual((direct as DataError).issues);
    expect(error.issues.map((issue) => issue.field)).toEqual(["дата", "километри", "вид"]);
    expect(error.message).toBe((direct as DataError).message);

    expect((await entry.list({ type: "тренировка" })).count).toBe(0);
  });

  it("число, което не е число (NaN пристига като null), се отказва", async () => {
    const { scope } = await newModule();
    const reply = await callPanelTool(
      database.db,
      scope,
      JSON.parse(
        JSON.stringify({
          name: "records_add",
          arguments: { type: "тренировка", fields: { ...workout, километри: Number.NaN } },
        }),
      ),
    );
    expect(reply.status).toBe(422);
    expect(errorOf(reply.body).issues).toEqual([
      { field: "километри", message: "Трябва да е число." },
    ]);
  });
});

describe("отказани съобщения от панела", () => {
  it.each([
    ["няма тяло", undefined],
    ["текст вместо обект", "records_list"],
    ["без име", { arguments: { type: "тренировка" } }],
    ["име, което не е текст", { name: 7, arguments: {} }],
    ["аргументи, които не са обект", { name: "records_list", arguments: "тренировка" }],
    ["излишен ключ до името", { name: "records_list", arguments: { type: "x" }, moduleId: "y" }],
  ])("грешна форма се отказва: %s", async (_label, body) => {
    const { scope } = await newModule();
    const reply = await callPanelTool(database.db, scope, body);
    expect(reply.status).toBe(400);
    expect(errorOf(reply.body).code).toBe("invalid_arguments");
  });

  it.each([
    "records_remove",
    "records_update",
    "records_get",
    "history",
    "__proto__",
    "../../chat/messages",
  ])("непознато действие се отказва: %s", async (name) => {
    const { scope } = await newModule();
    const reply = await callPanelTool(database.db, scope, { name, arguments: {} });
    expect(reply.status).toBe(404);
    expect(errorOf(reply.body).code).toBe("unknown_tool");
  });

  it("грешни аргументи се отказват с имената на полетата", async () => {
    const { scope } = await newModule();
    const reply = await callPanelTool(database.db, scope, {
      name: "records_list",
      arguments: { type: 5, limit: "много" },
    });
    expect(reply.status).toBe(400);
    const error = errorOf(reply.body);
    expect(error.code).toBe("invalid_arguments");
    expect(error.issues.map((issue) => issue.field)).toEqual(["type", "limit"]);
  });

  it("непознато поле във въпроса се отказва, без да хвърля", async () => {
    const { scope } = await newModule();
    const reply = await callPanelTool(database.db, scope, {
      name: "records_list",
      arguments: { type: "тренировка", where: { тайна: 1 } },
    });
    expect(reply.status).toBe(400);
    expect(errorOf(reply.body).code).toBe("invalid_query");
  });

  it("несъществуващ колега се отказва", async () => {
    const reply = await callPanelTool(
      database.db,
      { ownerId: LOCAL_OWNER, moduleId: "няма-такъв" },
      { name: "records_list", arguments: { type: "тренировка" } },
    );
    expect(reply.status).toBe(404);
    expect(errorOf(reply.body).code).toBe("not_found");
  });
});

describe("панелът стига само до записите на своя колега", () => {
  it("не чете и не пише записи на друг колега", async () => {
    const trainer = await newModule();
    const finance = await newModule(FINANCE);
    const expense = await finance.entry.add(
      { type: "разход", fields: { сума: 120, бележка: "тайна" } },
      "user",
    );

    // В аргументите няма място за колега: опитът да се посочи друг се отказва.
    for (const extra of [{ moduleId: finance.scope.moduleId }, { ownerId: "друг" }]) {
      for (const args of [
        { type: "разход", ...extra },
        { type: "тренировка", ...extra },
      ]) {
        const reply = await callPanelTool(database.db, trainer.scope, {
          name: "records_list",
          arguments: args,
        });
        expect(errorOf(reply.body).code).toBe("invalid_arguments");
      }
    }

    // Типът запис на другия колега не съществува за този панел.
    const list = await callPanelTool(database.db, trainer.scope, {
      name: "records_list",
      arguments: { type: "разход" },
    });
    expect(errorOf(list.body).code).toBe("invalid_query");

    const add = await callPanelTool(database.db, trainer.scope, {
      name: "records_add",
      arguments: { type: "разход", fields: { сума: 1 } },
    });
    expect(errorOf(add.body).code).toBe("invalid_record");

    // Запис на треньора не може да сочи към запис на другия колега.
    const linked = await callPanelTool(database.db, trainer.scope, {
      name: "records_add",
      arguments: { type: "тренировка", fields: workout, goalId: expense.id },
    });
    expect(errorOf(linked.body).code).toBe("invalid_record");

    expect(JSON.stringify([list.body, add.body, linked.body])).not.toContain("тайна");
    const untouched = await finance.entry.list({ type: "разход" });
    expect(untouched.count).toBe(1);
    expect(untouched.records[0]?.fields).toEqual({ сума: 120, бележка: "тайна" });
    expect(await finance.entry.history(expense.id)).toHaveLength(1);
    expect((await trainer.entry.list({ type: "тренировка" })).count).toBe(0);
  });
});

describe("таван за един панел (#109)", () => {
  const add = (fields: Record<string, unknown>) => ({
    name: "records_add",
    arguments: { type: "тренировка", fields },
  });

  it("панел, който вика входа в цикъл, получава отказ, а другият панел и самият колега остават използваеми", async () => {
    const trainer = await newModule();
    const finance = await newModule(FINANCE);
    let time = 0;
    const limiter = createPanelLimiter({ perMinute: 5, now: () => time });
    const call = (scope: typeof trainer.scope, body: unknown) =>
      callPanelTool(database.db, scope, body, limiter);

    const replies = [];
    for (let i = 0; i < 100; i++) {
      replies.push(await call(trainer.scope, add(workout)));
    }
    const refused = replies.filter((reply) => reply.status === 429);
    expect(replies.filter((reply) => reply.status === 200)).toHaveLength(5);
    expect(refused).toHaveLength(95);
    expect(errorOf(refused[0]?.body as PanelToolResponse)).toMatchObject({
      code: "rate_limited",
      message: expect.stringContaining("твърде често"),
    });
    // В базата има само приетите записи.
    expect((await trainer.entry.list({ type: "тренировка" })).count).toBe(5);

    // Друг колега не е засегнат, а след минута и този панел пак работи.
    const other = await call(finance.scope, {
      name: "records_add",
      arguments: { type: "разход", fields: { сума: 1 } },
    });
    expect(other.status).toBe(200);
    time = 60_000;
    expect((await call(trainer.scope, add(workout))).status).toBe(200);
  });

  it("запис над 16 KB се отказва с причина и нищо не се записва", async () => {
    const { scope, entry } = await newModule();
    const big = await callPanelTool(
      database.db,
      scope,
      add({ ...workout, вид: "а".repeat(PANEL_MAX_RECORD_BYTES) }),
    );
    expect(big.status).toBe(413);
    expect(errorOf(big.body)).toMatchObject({
      code: "too_large",
      message: expect.stringContaining("16 KB"),
    });
    expect((await entry.list({ type: "тренировка" })).count).toBe(0);
  });
});

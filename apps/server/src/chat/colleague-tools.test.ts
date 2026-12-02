import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type DataEntry, openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { parseModuleSpec } from "../modules/spec.ts";
import { loadModuleSpec, sampleSpecMarkdown } from "../modules/store.ts";
import type { AgentTool } from "./agent.ts";
import { recordTools } from "./colleague-tools.ts";

/** Модул без типове записи: само с цели. */
const NO_RECORDS = `---
name: Мотиватор
description: Напомня ти защо си започнал.
---

# Предназначение

- Да не се отказвам.
`;

describe("tools на колегата от типовете записи", () => {
  let database: Database;
  let entry: DataEntry;
  let tools: Record<string, AgentTool>;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    const markdown = sampleSpecMarkdown();
    const loaded = await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown });
    entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: loaded.moduleId });
    tools = recordTools(entry, loaded.spec);
  });

  afterEach(async () => {
    await database.close();
  });

  /** Вика tool както цикълът на агента: първо проверка на аргументите, после изпълнение. */
  async function call<T = Record<string, unknown>>(name: string, input: unknown): Promise<T> {
    const tool = tools[name];
    if (!tool) {
      throw new Error(`Няма tool „${name}“.`);
    }
    return (await tool.execute(tool.inputSchema.parse(input) as never)) as T;
  }

  const run = { дата: "2026-12-01", вид: "бягане", километри: 5, минути: 30 };

  it("има добави, покажи, промени и изтрий, както и tools за целите", () => {
    expect(Object.keys(tools)).toEqual([
      "add_record",
      "list_records",
      "update_record",
      "delete_record",
      "add_goal",
      "list_goals",
    ]);
  });

  it("имената на tools са само с латиница, за да ги приема всеки доставчик", () => {
    for (const name of Object.keys(tools)) {
      expect(name).toMatch(/^[a-z_]{1,64}$/);
    }
  });

  it("схемата на „добави“ идва от типа запис: полетата и кои са задължителни", () => {
    const schema = tools.add_record?.inputSchema;

    expect(schema?.safeParse({ type: "тренировка", fields: run }).success).toBe(true);
    expect(
      schema?.safeParse({ type: "тренировка", fields: { вид: "бягане", километри: 5 } }).success,
    ).toBe(false);
    expect(
      schema?.safeParse({ type: "тренировка", fields: { ...run, километри: "пет" } }).success,
    ).toBe(false);
    expect(schema?.safeParse({ type: "разход", fields: run }).success).toBe(false);
  });

  it("добавя запис от името на колегата", async () => {
    const added = await call<{ id: string }>("add_record", { type: "тренировка", fields: run });

    expect((await entry.get(added.id)).fields).toEqual(run);
    expect((await entry.history(added.id)).map((change) => change.author)).toEqual(["colleague"]);
  });

  it("показва записите за период със сбор, сметнат от базата", async () => {
    await call("add_record", { type: "тренировка", fields: run });
    await call("add_record", {
      type: "тренировка",
      fields: { ...run, дата: "2026-12-02", километри: 7.5 },
    });
    await call("add_record", {
      type: "тренировка",
      fields: { ...run, дата: "2026-11-20", километри: 10 },
    });

    const result = await call<{ count: number; sum: number; records: { fields: unknown }[] }>(
      "list_records",
      {
        type: "тренировка",
        dateField: "дата",
        from: "2026-11-30",
        to: "2026-12-06",
        aggregate: "километри",
      },
    );

    expect(result.count).toBe(2);
    expect(result.sum).toBe(12.5);
    expect(result.records).toHaveLength(2);
  });

  it("променя и изтрива запис по id", async () => {
    const added = await call<{ id: string }>("add_record", { type: "тренировка", fields: run });

    await call("update_record", { id: added.id, fields: { километри: 6, минути: null } });

    expect((await entry.get(added.id)).fields).toEqual({
      дата: "2026-12-01",
      вид: "бягане",
      километри: 6,
    });

    await call("delete_record", { id: added.id });

    await expect(entry.get(added.id)).rejects.toThrow();
  });

  it("невалиден запис се отказва от входа за данните с обяснение за модела", async () => {
    await expect(
      call("update_record", { id: "няма-такъв", fields: { километри: 6 } }),
    ).rejects.toThrow("Няма такъв запис");
  });

  it("целите се добавят активни и се показват с напредъка от записите", async () => {
    const goal = await call<{ id: string }>("add_goal", {
      name: "100 км до Нова година",
      target: 100,
      measureType: "тренировка",
      measureField: "километри",
    });
    await call("add_record", { type: "тренировка", fields: run, goalId: goal.id });
    await call("add_record", {
      type: "тренировка",
      fields: { ...run, километри: 20 },
      goalId: goal.id,
    });

    const { goals } = await call<{
      goals: { id: string; fields: Record<string, unknown>; progress: Record<string, unknown> }[];
    }>("list_goals", {});

    expect(goals).toHaveLength(1);
    expect(goals[0]?.fields).toMatchObject({ name: "100 км до Нова година", status: "active" });
    expect(goals[0]?.progress).toMatchObject({ value: 25, target: 100, share: 0.25 });
  });

  it("модул без типове записи има само tools за целите и по id", async () => {
    const spec = parseModuleSpec(NO_RECORDS);

    expect(Object.keys(recordTools(entry, spec))).toEqual([
      "update_record",
      "delete_record",
      "add_goal",
      "list_goals",
    ]);
  });
});

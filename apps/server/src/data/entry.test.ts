import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { recordChanges, records } from "../db/schema.ts";
import { GOAL_TYPE } from "../modules/spec.ts";
import { loadModuleSpec, sampleSpecMarkdown } from "../modules/store.ts";
import { type DataEntry, DataError, MAX_RECORDS, openDataEntry } from "./entry.ts";

const FINANCE = `---
name: Финанси
description: Следи разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: дата, type: date, required: true }
      - { name: сума, type: number, required: true }
      - { name: категория, type: choice, options: [храна, транспорт] }
      - { name: платено, type: boolean }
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

/** Всеки тест работи със свой нов модул, за да не си пречат записите. */
async function newModule(markdown = sampleSpecMarkdown(), ownerId = LOCAL_OWNER) {
  const { moduleId } = await loadModuleSpec(database.db, { ownerId, markdown });
  return openDataEntry(database.db, { ownerId, moduleId });
}

async function rowCounts() {
  const stored = await database.db.select().from(records);
  const changes = await database.db.select().from(recordChanges);
  return { records: stored.length, changes: changes.length };
}

async function failure(attempt: Promise<unknown>): Promise<DataError> {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof DataError) {
      return error;
    }
    throw error;
  }
  throw new Error("Очаквах входът за данните да откаже.");
}

function run(entry: DataEntry, date: string, km: number, kind = "бягане") {
  return entry.add(
    { type: "тренировка", fields: { дата: date, вид: kind, километри: km } },
    "user",
  );
}

describe("добавяне на запис", () => {
  it("валиден запис се пази и се чете обратно", async () => {
    const entry = await newModule();
    const added = await entry.add(
      { type: "тренировка", fields: { дата: "2026-12-01", вид: "бягане", километри: 5.5 } },
      "user",
    );

    expect(added).toMatchObject({
      type: "тренировка",
      fields: { дата: "2026-12-01", вид: "бягане", километри: 5.5 },
      goalId: null,
    });
    expect(await entry.get(added.id)).toEqual(added);
  });

  it.each([
    ["липсващо задължително поле", { вид: "бягане" }, "дата"],
    ["грешен тип на число", { дата: "2026-12-01", вид: "бягане", километри: "пет" }, "километри"],
    ["невалидна дата", { дата: "2026-02-30", вид: "бягане" }, "дата"],
    ["непознато поле", { дата: "2026-12-01", вид: "бягане", пулс: 150 }, "пулс"],
  ])("запис с %s се отказва и нищо не се записва", async (_name, fields, wrongField) => {
    const entry = await newModule();
    const before = await rowCounts();

    const error = await failure(entry.add({ type: "тренировка", fields }, "user"));

    expect(error.code).toBe("invalid_record");
    expect(error.issues.map((issue) => issue.field)).toEqual([wrongField]);
    expect(error.message).toContain(wrongField);
    expect(await rowCounts()).toEqual(before);
  });

  it("грешен избор и грешна булева стойност се отказват", async () => {
    const entry = await newModule(FINANCE);
    const error = await failure(
      entry.add(
        {
          type: "разход",
          fields: { дата: "2026-12-01", сума: 12, категория: "кино", платено: "да" },
        },
        "user",
      ),
    );
    expect(error.issues.map((issue) => issue.field)).toEqual(["категория", "платено"]);
  });

  it("непознат тип запис се отказва и нищо не се записва", async () => {
    const entry = await newModule();
    const before = await rowCounts();
    const error = await failure(entry.add({ type: "разход", fields: {} }, "user"));
    expect(error.code).toBe("invalid_record");
    expect(await rowCounts()).toEqual(before);
  });
});

describe("промяна на запис", () => {
  it("сменя само подадените полета", async () => {
    const entry = await newModule();
    const added = await run(entry, "2026-12-01", 5);
    const updated = await entry.update(added.id, { fields: { километри: 7 } }, "colleague");
    expect(updated.fields).toEqual({ дата: "2026-12-01", вид: "бягане", километри: 7 });
    expect(await entry.get(added.id)).toEqual(updated);
  });

  it("промяна с грешен тип или непознато поле се отказва и записът остава същият", async () => {
    const entry = await newModule();
    const added = await run(entry, "2026-12-01", 5);
    const before = await rowCounts();

    const wrongType = await failure(
      entry.update(added.id, { fields: { километри: "много" } }, "user"),
    );
    const unknown = await failure(entry.update(added.id, { fields: { пулс: 150 } }, "user"));
    const missing = await failure(entry.update(added.id, { fields: { дата: null } }, "user"));

    expect(wrongType.issues.map((issue) => issue.field)).toEqual(["километри"]);
    expect(unknown.issues.map((issue) => issue.field)).toEqual(["пулс"]);
    expect(missing.issues.map((issue) => issue.field)).toEqual(["дата"]);
    expect(await entry.get(added.id)).toEqual(added);
    expect(await rowCounts()).toEqual(before);
  });

  it("null за непознато поле се отказва и не оставя ред в историята (#86)", async () => {
    const entry = await newModule();
    const added = await run(entry, "2026-12-01", 5);
    const before = await rowCounts();

    const unknown = await failure(entry.update(added.id, { fields: { пулс: null } }, "user"));

    expect(unknown.issues.map((issue) => issue.field)).toEqual(["пулс"]);
    expect(await rowCounts()).toEqual(before);
    expect((await entry.history(added.id)).map((change) => change.action)).toEqual(["create"]);
  });
});

describe("показване", () => {
  it("„колко км избягах между 1 и 7 декември“: сума, брой и средно", async () => {
    const entry = await newModule();
    await run(entry, "2026-11-30", 100);
    await run(entry, "2026-12-01", 5);
    await run(entry, "2026-12-03", 10.5);
    await run(entry, "2026-12-07", 6);
    await run(entry, "2026-12-08", 100);
    await run(entry, "2026-12-04", 40, "колело");
    // Тренировка без километри влиза в броя, но не и в сумата и средното.
    await entry.add({ type: "тренировка", fields: { дата: "2026-12-05", вид: "бягане" } }, "user");

    const result = await entry.list({
      type: "тренировка",
      where: { вид: "бягане" },
      period: { field: "дата", from: "2026-12-01", to: "2026-12-07" },
      aggregate: "километри",
    });

    expect(result.count).toBe(4);
    expect(result.sum).toBe(21.5);
    expect(result.average).toBeCloseTo(21.5 / 3, 10);
    expect(result.hasMore).toBe(false);
    expect(result.records.map((record) => record.fields.дата).sort()).toEqual([
      "2026-12-01",
      "2026-12-03",
      "2026-12-05",
      "2026-12-07",
    ]);
  });

  it("без съвпадения сумата е 0, а средно няма", async () => {
    const entry = await newModule();
    const result = await entry.list({ type: "тренировка", aggregate: "километри" });
    expect(result).toMatchObject({ records: [], count: 0, sum: 0, average: null, hasMore: false });
  });

  it("филтрира по число, избор и булева стойност", async () => {
    const entry = await newModule(FINANCE);
    const add = (fields: Record<string, unknown>) => entry.add({ type: "разход", fields }, "panel");
    await add({ дата: "2026-12-01", сума: 12, категория: "храна", платено: true });
    await add({ дата: "2026-12-02", сума: 12, категория: "транспорт", платено: false });
    await add({ дата: "2026-12-03", сума: 30, категория: "храна", платено: false });

    expect((await entry.list({ type: "разход", where: { сума: 12 } })).count).toBe(2);
    expect((await entry.list({ type: "разход", where: { категория: "храна" } })).count).toBe(2);
    expect((await entry.list({ type: "разход", where: { платено: true } })).count).toBe(1);
    expect(
      (await entry.list({ type: "разход", where: { категория: "храна", платено: false } })).count,
    ).toBe(1);
  });

  it("при повече от 50 записа връща 50 и знак, че има още", async () => {
    const entry = await newModule();
    for (let day = 0; day < MAX_RECORDS + 10; day++) {
      await run(entry, "2026-12-01", 1);
    }

    const result = await entry.list({ type: "тренировка", aggregate: "километри" });

    expect(MAX_RECORDS).toBe(50);
    expect(result.records).toHaveLength(50);
    expect(result.hasMore).toBe(true);
    expect(result.count).toBe(60);
    expect(result.sum).toBe(60);
  });

  it("при точно 50 записа няма знак за още, а по-голям лимит не се приема", async () => {
    const entry = await newModule();
    for (let day = 0; day < MAX_RECORDS; day++) {
      await run(entry, "2026-12-01", 1);
    }
    const all = await entry.list({ type: "тренировка", limit: 500 });
    expect(all.records).toHaveLength(50);
    expect(all.hasMore).toBe(false);

    const few = await entry.list({ type: "тренировка", limit: 3 });
    expect(few.records).toHaveLength(3);
    expect(few.hasMore).toBe(true);
    expect(few.count).toBe(50);
  });

  it("отказва въпрос за непознато поле, период по недата и сума на нечисло", async () => {
    const entry = await newModule();
    const cases = [
      entry.list({ type: "разход" }),
      entry.list({ type: "тренировка", where: { пулс: 150 } }),
      entry.list({ type: "тренировка", where: { километри: "пет" } }),
      entry.list({ type: "тренировка", period: { field: "вид", from: "2026-12-01" } }),
      entry.list({ type: "тренировка", period: { field: "дата", from: "вчера" } }),
      entry.list({ type: "тренировка", aggregate: "вид" }),
    ];
    for (const attempt of cases) {
      expect((await failure(attempt)).code).toBe("invalid_query");
    }
  });
});

describe("граница между модулите", () => {
  it("модул не може да прочете или промени запис на друг модул", async () => {
    const trainer = await newModule();
    const finance = await newModule(FINANCE);
    const workout = await run(trainer, "2026-12-01", 5);
    const [created] = await trainer.history(workout.id);
    const before = await rowCounts();

    const attempts = [
      finance.get(workout.id),
      finance.update(workout.id, { fields: { километри: 99 } }, "colleague"),
      finance.remove(workout.id, "colleague"),
      finance.history(workout.id),
      finance.revert(created?.id ?? -1, "colleague"),
    ];
    for (const attempt of attempts) {
      expect((await failure(attempt)).code).toBe("not_found");
    }

    expect(await trainer.get(workout.id)).toEqual(workout);
    expect(await rowCounts()).toEqual(before);
  });

  it("два модула с един и същ тип запис не виждат записите си в списъка", async () => {
    const first = await newModule();
    const second = await newModule();
    await run(first, "2026-12-01", 5);

    const seen = await second.list({ type: "тренировка", aggregate: "километри" });
    expect(seen).toMatchObject({ records: [], count: 0, sum: 0 });
  });

  it("запис не може да сочи към цел на друг модул", async () => {
    const trainer = await newModule();
    const finance = await newModule(FINANCE);
    const foreignGoal = await finance.add(
      { type: GOAL_TYPE.name, fields: { name: "Да спестя 500 лв.", status: "active" } },
      "user",
    );

    const error = await failure(
      trainer.add(
        {
          type: "тренировка",
          fields: { дата: "2026-12-01", вид: "бягане" },
          goalId: foreignGoal.id,
        },
        "user",
      ),
    );
    expect(error.code).toBe("invalid_record");
    expect(error.issues.map((issue) => issue.field)).toEqual(["goalId"]);
  });

  it("друг собственик не стига до модула и записите му", async () => {
    const mine = await newModule();
    const workout = await run(mine, "2026-12-01", 5);

    await expect(
      openDataEntry(database.db, { ownerId: "друг", moduleId: mine.moduleId }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: "няма-такъв" }),
    ).rejects.toMatchObject({ code: "not_found" });

    const [row] = await database.db.select().from(records);
    expect(row?.ownerId).toBe(LOCAL_OWNER);
    expect(await mine.get(workout.id)).toEqual(workout);
  });
});

describe("история", () => {
  it("пази старите стойности и автора при промяна и изтриване", async () => {
    const entry = await newModule();
    const added = await run(entry, "2026-12-01", 5);
    await entry.update(added.id, { fields: { километри: 7 } }, "colleague");
    await entry.remove(added.id, "panel");

    expect((await failure(entry.get(added.id))).code).toBe("not_found");
    expect((await entry.list({ type: "тренировка" })).count).toBe(0);

    const history = await entry.history(added.id);
    const original = { fields: { дата: "2026-12-01", вид: "бягане", километри: 5 }, goalId: null };
    const changed = { fields: { дата: "2026-12-01", вид: "бягане", километри: 7 }, goalId: null };
    expect(
      history.map(({ action, author, before, after }) => ({ action, author, before, after })),
    ).toEqual([
      { action: "create", author: "user", before: null, after: original },
      { action: "update", author: "colleague", before: original, after: changed },
      { action: "delete", author: "panel", before: changed, after: null },
    ]);
    for (const change of history) {
      expect(change.at).toBeInstanceOf(Date);
    }
  });

  it("изтрит запис се връща, а после се връща и старата му стойност", async () => {
    const entry = await newModule();
    const added = await run(entry, "2026-12-01", 5);
    await entry.update(added.id, { fields: { километри: 7 } }, "colleague");
    await entry.remove(added.id, "colleague");
    const [, updateChange, deleteChange] = await entry.history(added.id);

    const restored = await entry.revert(deleteChange?.id ?? -1, "user");
    expect(restored?.fields.километри).toBe(7);
    expect((await entry.get(added.id)).fields.километри).toBe(7);

    const original = await entry.revert(updateChange?.id ?? -1, "proposal");
    expect(original?.fields.километри).toBe(5);
    expect((await entry.get(added.id)).fields.километри).toBe(5);

    const history = await entry.history(added.id);
    expect(history.map((change) => [change.action, change.author])).toEqual([
      ["create", "user"],
      ["update", "colleague"],
      ["delete", "colleague"],
      ["revert", "user"],
      ["revert", "proposal"],
    ]);
    expect(history.at(-1)?.before).toMatchObject({ fields: { километри: 7 } });
  });

  it("връщането на добавяне маха записа", async () => {
    const entry = await newModule();
    const added = await run(entry, "2026-12-01", 5);
    const [created] = await entry.history(added.id);

    expect(await entry.revert(created?.id ?? -1, "user")).toBeNull();
    expect((await failure(entry.get(added.id))).code).toBe("not_found");
  });

  it("непознат автор се отказва и нищо не се записва", async () => {
    const entry = await newModule();
    const before = await rowCounts();
    const attempt = entry.add(
      { type: "тренировка", fields: { дата: "2026-12-01", вид: "бягане" } },
      "никой" as never,
    );
    expect((await failure(attempt)).code).toBe("invalid_record");
    expect(await rowCounts()).toEqual(before);
  });
});

describe("цели", () => {
  it("всеки модул има вграден тип запис за цел с име, срок, статус и напредък", async () => {
    const entry = await newModule(FINANCE);
    const goal = await entry.add(
      {
        type: GOAL_TYPE.name,
        fields: { name: "Да спестя 500 лв.", deadline: "2027-03-01", status: "active" },
      },
      "user",
    );
    expect((await entry.list({ type: GOAL_TYPE.name })).records).toEqual([goal]);

    const noName = await failure(
      entry.add({ type: GOAL_TYPE.name, fields: { status: "active" } }, "user"),
    );
    const badStatus = await failure(
      entry.add({ type: GOAL_TYPE.name, fields: { name: "Цел", status: "почти" } }, "user"),
    );
    expect(noName.issues.map((issue) => issue.field)).toEqual(["name"]);
    expect(badStatus.issues.map((issue) => issue.field)).toEqual(["status"]);
  });

  it("запис, който сочи към цел, се намира по целта и напредъкът се смята от записите", async () => {
    const entry = await newModule();
    const goal = await entry.add(
      {
        type: GOAL_TYPE.name,
        fields: {
          name: "Да избягам 40 км през декември",
          deadline: "2026-12-31",
          status: "active",
          target: 40,
          measureType: "тренировка",
          measureField: "километри",
        },
      },
      "user",
    );
    const linked = (date: string, km: number) =>
      entry.add(
        {
          type: "тренировка",
          fields: { дата: date, вид: "бягане", километри: km },
          goalId: goal.id,
        },
        "user",
      );
    const first = await linked("2026-12-01", 4);
    const second = await linked("2026-12-03", 6);
    await run(entry, "2026-12-04", 100);

    const found = await entry.list({ type: "тренировка", goalId: goal.id, aggregate: "километри" });
    expect(found.records.map((record) => record.id).sort()).toEqual([first.id, second.id].sort());
    expect(found.sum).toBe(10);
    expect(await entry.goalProgress(goal.id)).toEqual({
      goalId: goal.id,
      records: 2,
      value: 10,
      target: 40,
      share: 0.25,
    });

    // Напредъкът следва записите: промяна, изтриване и откачане от целта се виждат веднага.
    await entry.update(first.id, { fields: { километри: 14 } }, "user");
    expect((await entry.goalProgress(goal.id)).value).toBe(20);
    await entry.remove(second.id, "user");
    expect(await entry.goalProgress(goal.id)).toMatchObject({ records: 1, value: 14, share: 0.35 });
    await entry.update(first.id, { goalId: null }, "user");
    expect(await entry.goalProgress(goal.id)).toMatchObject({ records: 0, value: 0, share: 0 });
  });

  it("цел без мярка брои само записите си", async () => {
    const entry = await newModule();
    const goal = await entry.add(
      { type: GOAL_TYPE.name, fields: { name: "Да тренирам редовно", status: "active" } },
      "user",
    );
    await entry.add(
      { type: "тренировка", fields: { дата: "2026-12-01", вид: "йога" }, goalId: goal.id },
      "user",
    );
    expect(await entry.goalProgress(goal.id)).toEqual({
      goalId: goal.id,
      records: 1,
      value: null,
      target: null,
      share: null,
    });
  });

  it("отказва връзка към нещо, което не е цел, и мярка по непознато или нечислово поле", async () => {
    const entry = await newModule();
    const workout = await run(entry, "2026-12-01", 5);
    const goalFields = { name: "Цел", status: "active", target: 10, measureType: "тренировка" };

    const notGoal = await failure(
      entry.add(
        { type: "тренировка", fields: { дата: "2026-12-02", вид: "бягане" }, goalId: workout.id },
        "user",
      ),
    );
    const textMeasure = await failure(
      entry.add({ type: GOAL_TYPE.name, fields: { ...goalFields, measureField: "вид" } }, "user"),
    );
    const halfMeasure = await failure(
      entry.add(
        { type: GOAL_TYPE.name, fields: { name: "Цел", status: "active", target: 10 } },
        "user",
      ),
    );
    const notAGoal = await failure(entry.goalProgress(workout.id));

    expect(notGoal.issues.map((issue) => issue.field)).toEqual(["goalId"]);
    expect(textMeasure.issues.map((issue) => issue.field)).toEqual(["measureField"]);
    expect(halfMeasure.issues.map((issue) => issue.field)).toEqual(["measureType"]);
    expect(notAGoal.code).toBe("not_found");
  });
});

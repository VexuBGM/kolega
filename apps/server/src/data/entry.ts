import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type RecordSnapshot, recordChanges, records } from "../db/schema.ts";
import { GOAL_TYPE, type ModuleSpec, type RecordType } from "../modules/spec.ts";
import { currentSpec } from "../modules/store.ts";
import { visibleVersions } from "../modules/versions.ts";
import { emitRecordChange } from "./events.ts";
import { checkFields, checkValue, type FieldIssue, isDate } from "./validate.ts";

/**
 * Входът за данните на един модул: добави, покажи, промени, изтрий (ADR 0001, ADR 0002).
 * Всичко, което чете или пише записи (tools, панел, приети предложения), минава оттук.
 * Входът е вързан за един собственик и един модул и не стига до нищо извън тях.
 */

/** Най-много толкова записа се връщат наведнъж. */
export const MAX_RECORDS = 50;

/** Кой е направил промяната: потребителят, колегата, панелът или прието предложение. */
export const AUTHORS = ["user", "colleague", "panel", "proposal"] as const;
export type Author = (typeof AUTHORS)[number];

export type ChangeAction = "create" | "update" | "delete" | "revert";

export type DataErrorCode = "not_found" | "invalid_record" | "invalid_query";

export class DataError extends Error {
  readonly code: DataErrorCode;
  readonly issues: FieldIssue[];

  constructor(code: DataErrorCode, message: string, issues: FieldIssue[] = []) {
    const details = issues.map((issue) => `„${issue.field}“: ${issue.message}`).join(" ");
    super(details ? `${message} ${details}` : message);
    this.name = "DataError";
    this.code = code;
    this.issues = issues;
  }
}

export type StoredRecord = {
  id: string;
  type: string;
  fields: Record<string, unknown>;
  goalId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type RecordChange = {
  id: number;
  action: ChangeAction;
  author: Author;
  /** Стойностите преди промяната. Няма ги при добавяне и при връщане на изтрит запис. */
  before: RecordSnapshot | null;
  /** Стойностите след промяната. Няма ги, когато записът е изтрит. */
  after: RecordSnapshot | null;
  at: Date;
};

export type ListQuery = {
  type: string;
  /** Само записите, в които тези полета имат точно тези стойности. */
  where?: Record<string, unknown>;
  /** Период по поле с дата, включително двата края (ГГГГ-ММ-ДД). */
  period?: { field: string; from?: string; to?: string };
  /** Само записите, които сочат към тази цел. */
  goalId?: string;
  /** Числово поле, за което да се върнат сума и средно. */
  aggregate?: string;
  /** Колко записа да се върнат. Най-много `MAX_RECORDS`. */
  limit?: number;
};

export type ListResult = {
  /** Най-новите записи, най-много `MAX_RECORDS`. */
  records: StoredRecord[];
  /** Колко записа отговарят общо, не само върнатите. */
  count: number;
  /** Има още записи извън върнатите. */
  hasMore: boolean;
  /** Сума и средно на полето от `aggregate` върху всички отговарящи записи. */
  sum: number | null;
  average: number | null;
};

export type GoalProgress = {
  goalId: string;
  /** Колко записа сочат към целта. */
  records: number;
  /** Събраното по мярката на целта. Няма го, ако целта няма мярка. */
  value: number | null;
  target: number | null;
  /** Каква част от целта е стигната: 0.25 е една четвърт. */
  share: number | null;
};

export type DataEntry = {
  readonly moduleId: string;
  add(
    input: { type: string; fields: Record<string, unknown>; goalId?: string | null },
    author: Author,
  ): Promise<StoredRecord>;
  /** Проверява запис като `add`, без да пише. Хвърля `invalid_record` с всички проблеми. */
  validate(input: {
    type: string;
    fields: Record<string, unknown>;
    goalId?: string | null;
  }): Promise<void>;
  get(id: string): Promise<StoredRecord>;
  list(query: ListQuery): Promise<ListResult>;
  /** Сменя само подадените полета. Стойност `null` маха полето. */
  update(
    id: string,
    patch: { fields?: Record<string, unknown>; goalId?: string | null },
    author: Author,
  ): Promise<StoredRecord>;
  remove(id: string, author: Author): Promise<void>;
  /** Всички промени на записа от най-старата към най-новата. Работи и за изтрит запис. */
  history(id: string): Promise<RecordChange[]>;
  /**
   * Връща записа както е бил преди дадена промяна. Връщането на добавяне маха записа
   * и резултатът е `null`. Самото връщане също влиза в историята.
   */
  revert(changeId: number, author: Author): Promise<StoredRecord | null>;
  goalProgress(goalId: string): Promise<GoalProgress>;
  /** Id-тата на записите от този тип, които имат стойност в полето (#64). */
  withField(type: string, field: string): Promise<string[]>;
};

type Executor = Pick<Db, "select" | "insert" | "update">;
type Row = typeof records.$inferSelect;

const columns = {
  id: records.id,
  type: records.type,
  fields: records.fields,
  goalId: records.goalId,
  createdAt: records.createdAt,
  updatedAt: records.updatedAt,
};

function toRecord(row: Row): StoredRecord {
  const { id, type, fields, goalId, createdAt, updatedAt } = row;
  return { id, type, fields, goalId, createdAt, updatedAt };
}

const snapshotOf = (row: { fields: Record<string, unknown>; goalId: string | null }) => ({
  fields: row.fields,
  goalId: row.goalId,
});

const notFound = () => new DataError("not_found", "Няма такъв запис в този модул.");

const fieldText = (field: string) => sql`${records.fields}->>(${field}::text)`;

/** Отваря входа за данните на един модул. Хвърля `not_found`, ако собственикът няма такъв модул. */
export async function openDataEntry(
  db: Db,
  scope: { ownerId: string; moduleId: string },
): Promise<DataEntry> {
  const [current, versions] = await Promise.all([
    currentSpec(db, scope),
    visibleVersions(db, scope),
  ]);
  if (!current || !versions) {
    throw new DataError("not_found", "Няма такъв модул.");
  }
  return createDataEntry(db, scope, current.spec, { ...versions, current: current.version });
}

function createDataEntry(
  db: Db,
  scope: { ownerId: string; moduleId: string },
  spec: ModuleSpec,
  versions: { current: number; lineage: number[] },
): DataEntry {
  const types = new Map<string, RecordType>(
    [GOAL_TYPE, ...spec.recordTypes].map((type) => [type.name, type]),
  );
  /** Границата на модула: това условие влиза във всяка заявка на входа. */
  const inModule = and(
    eq(records.ownerId, scope.ownerId),
    eq(records.moduleId, scope.moduleId),
    // Записите на отменена версия са скрити, докато версията не се върне (#64).
    or(isNull(records.moduleVersion), inArray(records.moduleVersion, versions.lineage)),
  );

  async function find(
    executor: Executor,
    id: string,
    options: { deleted?: boolean; lock?: boolean } = {},
  ): Promise<Row | undefined> {
    const query = executor
      .select()
      .from(records)
      .where(
        and(inModule, eq(records.id, id), options.deleted ? undefined : isNull(records.deletedAt)),
      );
    const [row] = await (options.lock ? query.for("update") : query);
    return row;
  }

  function checkAuthor(author: Author) {
    if (!AUTHORS.includes(author)) {
      throw new DataError("invalid_record", "Промяната няма познат автор.", [
        { field: "author", message: `Трябва да е едно от: ${AUTHORS.join(", ")}.` },
      ]);
    }
  }

  /** Мярката на цел: и трите полета заедно, а полето е числово поле на тип запис от модула. */
  function checkMeasure(fields: Record<string, unknown>): FieldIssue[] {
    const { target, measureType, measureField } = fields;
    if (target === undefined && measureType === undefined && measureField === undefined) {
      return [];
    }
    const all = "Мярката на целта иска target, measureType и measureField заедно.";
    if (typeof measureType !== "string") {
      return [{ field: "measureType", message: all }];
    }
    const type = measureType === GOAL_TYPE.name ? undefined : types.get(measureType);
    if (!type) {
      return [{ field: "measureType", message: "Модулът няма такъв тип запис." }];
    }
    if (typeof measureField !== "string") {
      return [{ field: "measureField", message: all }];
    }
    if (type.fields.find((field) => field.name === measureField)?.type !== "number") {
      return [{ field: "measureField", message: `Типът „${type.name}“ няма такова числово поле.` }];
    }
    if (typeof target !== "number") {
      return [{ field: "target", message: all }];
    }
    return target > 0 ? [] : [{ field: "target", message: "Трябва да е число над 0." }];
  }

  /** Пълната проверка преди всяко писане. Хвърля `invalid_record` с всички проблеми. */
  async function check(executor: Executor, typeName: string, snapshot: RecordSnapshot) {
    const type = types.get(typeName);
    if (!type) {
      throw new DataError("invalid_record", "Записът не е приет.", [
        { field: "type", message: `Модулът няма тип запис „${typeName}“.` },
      ]);
    }
    const issues = checkFields(type, snapshot.fields);
    const fieldsOk = issues.length === 0;

    if (type === GOAL_TYPE && fieldsOk) {
      issues.push(...checkMeasure(snapshot.fields));
    }
    if (snapshot.goalId !== null) {
      if (typeof snapshot.goalId !== "string") {
        issues.push({ field: "goalId", message: "Трябва да е цел от този модул." });
      } else if (type === GOAL_TYPE) {
        issues.push({ field: "goalId", message: "Цел не може да сочи към друга цел." });
      } else if ((await find(executor, snapshot.goalId))?.type !== GOAL_TYPE.name) {
        issues.push({ field: "goalId", message: "Няма такава цел в този модул." });
      }
    }
    if (issues.length > 0) {
      throw new DataError("invalid_record", "Записът не е приет.", issues);
    }
  }

  async function log(
    executor: Executor,
    recordId: string,
    action: ChangeAction,
    author: Author,
    before: RecordSnapshot | null,
    after: RecordSnapshot | null,
  ) {
    await executor
      .insert(recordChanges)
      .values({ ...scope, recordId, action, author, before, after });
  }

  /** Условията на един въпрос към записите. Хвърля `invalid_query` при непознато поле. */
  function conditionsOf(query: ListQuery): SQL[] {
    const type = types.get(query.type);
    const reject = (field: string, message: string) =>
      new DataError("invalid_query", "Въпросът към записите не е приет.", [{ field, message }]);
    if (!type) {
      throw reject("type", `Модулът няма тип запис „${query.type}“.`);
    }
    const fieldOf = (name: string) => {
      const field = type.fields.find((candidate) => candidate.name === name);
      if (!field) {
        throw reject(name, `Типът „${type.name}“ няма такова поле.`);
      }
      return field;
    };
    const conditions: SQL[] = [eq(records.type, type.name), isNull(records.deletedAt)];

    for (const [name, value] of Object.entries(query.where ?? {})) {
      const problem = checkValue(fieldOf(name), value);
      if (problem) {
        throw reject(name, problem);
      }
      conditions.push(sql`${records.fields} @> ${JSON.stringify({ [name]: value })}::jsonb`);
    }

    if (query.period) {
      const { field, from, to } = query.period;
      if (fieldOf(field).type !== "date") {
        throw reject(field, "Период се задава само по поле с дата.");
      }
      for (const bound of [from, to]) {
        if (bound !== undefined && !isDate(bound)) {
          throw reject(field, "Краищата на периода са дати във вида ГГГГ-ММ-ДД.");
        }
      }
      // Датите са ГГГГ-ММ-ДД, затова подредбата им като текст е и подредба по време.
      if (from !== undefined) {
        conditions.push(sql`${fieldText(field)} >= ${from}`);
      }
      if (to !== undefined) {
        conditions.push(sql`${fieldText(field)} <= ${to}`);
      }
    }

    if (query.goalId !== undefined) {
      conditions.push(eq(records.goalId, query.goalId));
    }
    if (query.aggregate !== undefined && fieldOf(query.aggregate).type !== "number") {
      throw reject(query.aggregate, "Сума и средно има само за числово поле.");
    }
    return conditions;
  }

  async function totals(conditions: SQL[], numberField: string | undefined) {
    const value = numberField ? sql`(${fieldText(numberField)})::numeric` : sql`null::numeric`;
    const [row] = await db
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
        sum: sql<string | null>`sum(${value})`,
        average: sql<string | null>`avg(${value})`,
      })
      .from(records)
      .where(and(inModule, ...conditions));
    return {
      count: row?.count ?? 0,
      sum: numberField ? Number(row?.sum ?? 0) : null,
      average: row?.average == null ? null : Number(row.average),
    };
  }

  /** Съобщава промяната чак след като писането е минало. */
  const changed = (recordId: string, action: ChangeAction) =>
    emitRecordChange({ ...scope, recordId, action });

  return {
    moduleId: scope.moduleId,

    async add(input, author) {
      checkAuthor(author);
      const snapshot = { fields: input.fields, goalId: input.goalId ?? null };
      const added = await db.transaction(async (tx) => {
        await check(tx, input.type, snapshot);
        const [row] = await tx
          .insert(records)
          .values({
            ...scope,
            id: randomUUID(),
            type: input.type,
            ...snapshot,
            moduleVersion: versions.current,
          })
          .returning();
        if (!row) {
          throw new Error("Записът не се добави.");
        }
        await log(tx, row.id, "create", author, null, snapshotOf(row));
        return toRecord(row);
      });
      changed(added.id, "create");
      return added;
    },

    async validate(input) {
      await check(db, input.type, { fields: input.fields, goalId: input.goalId ?? null });
    },

    async get(id) {
      const row = await find(db, id);
      if (!row) {
        throw notFound();
      }
      return toRecord(row);
    },

    async list(query) {
      const conditions = conditionsOf(query);
      const limit = Math.min(Math.max(Math.trunc(query.limit ?? MAX_RECORDS), 1), MAX_RECORDS);
      const rows = await db
        .select(columns)
        .from(records)
        .where(and(inModule, ...conditions))
        .orderBy(desc(records.createdAt), desc(records.id))
        .limit(limit);
      const { count, sum, average } = await totals(conditions, query.aggregate);
      return { records: rows, count, hasMore: count > rows.length, sum, average };
    },

    async update(id, patch, author) {
      checkAuthor(author);
      const saved = await db.transaction(async (tx) => {
        const row = await find(tx, id, { lock: true });
        if (!row) {
          throw notFound();
        }
        const fields = { ...row.fields };
        const knownFields = new Set(types.get(row.type)?.fields.map((field) => field.name));
        const unknown: FieldIssue[] = [];
        for (const [name, value] of Object.entries(patch.fields ?? {})) {
          if (value === null) {
            // `null` за непознато поле, което записът и няма, е грешка като всяко друго непознато
            // поле (#86). Остатък от махнато поле още може да се изчисти.
            if (!knownFields.has(name) && !Object.hasOwn(row.fields, name)) {
              unknown.push({ field: name, message: `Типът „${row.type}“ няма такова поле.` });
            }
            delete fields[name];
          } else {
            fields[name] = value;
          }
        }
        if (unknown.length > 0) {
          throw new DataError("invalid_record", "Записът не е приет.", unknown);
        }
        const after = { fields, goalId: patch.goalId === undefined ? row.goalId : patch.goalId };
        await check(tx, row.type, after);

        const [updated] = await tx
          .update(records)
          .set({ ...after, updatedAt: new Date() })
          .where(eq(records.id, row.id))
          .returning();
        if (!updated) {
          throw notFound();
        }
        await log(tx, row.id, "update", author, snapshotOf(row), snapshotOf(updated));
        return toRecord(updated);
      });
      changed(saved.id, "update");
      return saved;
    },

    async remove(id, author) {
      checkAuthor(author);
      await db.transaction(async (tx) => {
        const row = await find(tx, id, { lock: true });
        if (!row) {
          throw notFound();
        }
        await tx.update(records).set({ deletedAt: new Date() }).where(eq(records.id, row.id));
        await log(tx, row.id, "delete", author, snapshotOf(row), null);
      });
      changed(id, "delete");
    },

    async history(id) {
      if (!(await find(db, id, { deleted: true }))) {
        throw notFound();
      }
      const rows = await db
        .select()
        .from(recordChanges)
        .where(
          and(
            eq(recordChanges.ownerId, scope.ownerId),
            eq(recordChanges.moduleId, scope.moduleId),
            eq(recordChanges.recordId, id),
          ),
        )
        .orderBy(asc(recordChanges.id));
      return rows.map((row) => ({
        id: row.id,
        action: row.action as ChangeAction,
        author: row.author as Author,
        before: row.before,
        after: row.after,
        at: row.createdAt,
      }));
    },

    async revert(changeId, author) {
      checkAuthor(author);
      const result = await db.transaction(async (tx) => {
        const [change] = await tx
          .select()
          .from(recordChanges)
          .where(
            and(
              eq(recordChanges.ownerId, scope.ownerId),
              eq(recordChanges.moduleId, scope.moduleId),
              eq(recordChanges.id, changeId),
            ),
          );
        const row = change && (await find(tx, change.recordId, { deleted: true, lock: true }));
        if (!change || !row) {
          throw new DataError("not_found", "Няма такава промяна в този модул.");
        }
        const now = row.deletedAt ? null : snapshotOf(row);
        const target = change.before;
        if (target) {
          await check(tx, row.type, target);
        }

        const [reverted] = await tx
          .update(records)
          .set(
            target
              ? { ...target, deletedAt: null, updatedAt: new Date() }
              : { deletedAt: row.deletedAt ?? new Date() },
          )
          .where(eq(records.id, row.id))
          .returning();
        if (!reverted) {
          throw notFound();
        }
        await log(tx, row.id, "revert", author, now, target);
        return { recordId: row.id, record: target ? toRecord(reverted) : null };
      });
      changed(result.recordId, "revert");
      return result.record;
    },

    async goalProgress(goalId) {
      const goal = await find(db, goalId);
      if (goal?.type !== GOAL_TYPE.name) {
        throw new DataError("not_found", "Няма такава цел в този модул.");
      }
      const linked = [eq(records.goalId, goal.id), isNull(records.deletedAt)];
      const { count } = await totals(linked, undefined);

      const { target, measureType, measureField } = goal.fields;
      if (
        typeof target !== "number" ||
        typeof measureType !== "string" ||
        typeof measureField !== "string"
      ) {
        return { goalId: goal.id, records: count, value: null, target: null, share: null };
      }
      const measured = await totals([...linked, eq(records.type, measureType)], measureField);
      const value = measured.sum ?? 0;
      return { goalId: goal.id, records: count, value, target, share: value / target };
    },

    async withField(type, field) {
      const rows = await db
        .select({ id: records.id })
        .from(records)
        .where(
          and(
            inModule,
            eq(records.type, type),
            isNull(records.deletedAt),
            sql`${records.fields} ? ${field}`,
          ),
        )
        .orderBy(asc(records.createdAt), asc(records.id));
      return rows.map((row) => row.id);
    },
  };
}

import { z } from "zod";
import type { DataEntry, StoredRecord } from "../data/entry.ts";
import { t } from "../i18n/bg.ts";
import { type FieldSpec, GOAL_TYPE, type ModuleSpec, type RecordType } from "../modules/spec.ts";
import type { AgentTool } from "./agent.ts";

/**
 * Tools на колегата, направени от типовете записи в спецификацията му: добави, покажи,
 * промени, изтрий и за целите. Всички минават през входа за данните на неговия модул,
 * затова колегата не стига до записи на друг модул.
 *
 * Имената на tools са на латиница, защото доставчиците на модели приемат само такива.
 * Имената на типовете и полетата остават каквито са в спецификацията.
 */

function valueSchema(field: FieldSpec): z.ZodType {
  switch (field.type) {
    case "text":
      return z.string();
    case "number":
      return z.number();
    case "boolean":
      return z.boolean();
    case "date":
      return z.string().describe("ГГГГ-ММ-ДД");
    case "choice":
      return z.enum(field.options as [string, ...string[]]);
  }
}

/** Полетата на един тип запис като схема: задължителните са задължителни и в нея. */
function fieldsSchema(type: RecordType) {
  return z.strictObject(
    Object.fromEntries(
      type.fields.map((field) => [
        field.name,
        field.required ? valueSchema(field) : valueSchema(field).optional(),
      ]),
    ),
  );
}

/** Записът във вида, в който го вижда моделът. */
function shown(record: StoredRecord) {
  return { id: record.id, type: record.type, fields: record.fields, goalId: record.goalId };
}

/** Кратко описание на типовете записи за инструкциите на колегата. */
export function describeRecordTypes(spec: ModuleSpec): string[] {
  return spec.recordTypes.map((type) => {
    const fields = type.fields.map((field) => {
      const kind = field.options ? `${field.type}: ${field.options.join(" | ")}` : field.type;
      return `${field.name} (${kind}${field.required ? `, ${t.colleague.required}` : ""})`;
    });
    return `- ${type.name}: ${fields.join(", ")}`;
  });
}

export function recordTools(entry: DataEntry, spec: ModuleSpec): Record<string, AgentTool> {
  const texts = t.colleague.tools;
  const typeNames = spec.recordTypes.map((type) => type.name);
  const tools: Record<string, AgentTool> = {};
  // Схемите имат много незадължителни полета, затова не са в строгия режим на доставчика.
  const define = <Schema extends z.ZodType>(
    name: string,
    description: string,
    inputSchema: Schema,
    execute: (input: z.infer<Schema>) => Promise<unknown>,
  ) => {
    tools[name] = { description, inputSchema, strict: false, execute };
  };

  if (typeNames.length > 0) {
    const shapes = spec.recordTypes.map(fieldsSchema);
    const type = z.enum(typeNames as [string, ...string[]]);
    const fields = shapes.length === 1 ? (shapes[0] as (typeof shapes)[number]) : z.union(shapes);

    define(
      "add_record",
      texts.add,
      z.strictObject({ type, fields, goalId: z.string().optional() }),
      async (input) => shown(await entry.add(input, "colleague")),
    );
    define(
      "list_records",
      texts.list,
      z.strictObject({
        type,
        where: z.record(z.string(), z.unknown()).optional(),
        dateField: z.string().optional(),
        from: z.string().optional().describe("ГГГГ-ММ-ДД"),
        to: z.string().optional().describe("ГГГГ-ММ-ДД"),
        goalId: z.string().optional(),
        aggregate: z.string().optional(),
        limit: z.number().int().positive().optional(),
      }),
      async ({ dateField, from, to, ...query }) => {
        const period = dateField === undefined ? undefined : { field: dateField, from, to };
        const result = await entry.list({ ...query, ...(period ? { period } : {}) });
        return { ...result, records: result.records.map(shown) };
      },
    );
  }

  define(
    "update_record",
    texts.update,
    z.strictObject({
      id: z.string(),
      fields: z.record(z.string(), z.unknown()).optional(),
      goalId: z.string().nullable().optional(),
    }),
    async ({ id, ...patch }) => shown(await entry.update(id, patch, "colleague")),
  );
  define("delete_record", texts.remove, z.strictObject({ id: z.string() }), async ({ id }) => {
    await entry.remove(id, "colleague");
    return { deleted: id };
  });

  define(
    "add_goal",
    texts.addGoal,
    z.strictObject({
      name: z.string(),
      deadline: z.string().optional().describe("ГГГГ-ММ-ДД"),
      target: z.number().optional(),
      measureType: z.string().optional(),
      measureField: z.string().optional(),
    }),
    async (input) =>
      shown(
        await entry.add(
          { type: GOAL_TYPE.name, fields: { ...input, status: "active" } },
          "colleague",
        ),
      ),
  );
  define("list_goals", texts.listGoals, z.strictObject({}), async () => {
    const { records } = await entry.list({ type: GOAL_TYPE.name });
    const goals = await Promise.all(
      records.map(async (goal) => ({
        ...shown(goal),
        progress: await entry.goalProgress(goal.id),
      })),
    );
    return { goals };
  });

  return tools;
}

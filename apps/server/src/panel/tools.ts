import {
  isPanelTool,
  type PanelToolErrorCode,
  type PanelToolName,
  type PanelToolResponse,
} from "@kolega/shared";
import { z } from "zod";
import { bg } from "zod/locales";
import { type DataEntry, DataError, openDataEntry } from "../data/entry.ts";
import type { FieldIssue } from "../data/validate.ts";
import type { Db } from "../db/client.ts";
import {
  PANEL_MAX_RECORD_BYTES,
  PANEL_REQUESTS_PER_MINUTE,
  type PanelLimiter,
  recordBytes,
} from "./limits.ts";

/**
 * Действията на панела върху записите. Всяко минава през входа за данните на
 * един модул, с автор „панел“ и със същата проверка по типа запис като tools на
 * колегата. Модулът идва от адреса, който приложението избира, никога от панела:
 * в аргументите няма място за модул и всеки непознат ключ се отказва.
 */

const requestSchema = z.strictObject({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

const fieldsSchema = z.record(z.string(), z.unknown());

const argumentSchemas = {
  records_list: z.strictObject({
    type: z.string(),
    where: fieldsSchema.optional(),
    period: z
      .strictObject({ field: z.string(), from: z.string().optional(), to: z.string().optional() })
      .optional(),
    goalId: z.string().optional(),
    aggregate: z.string().optional(),
    limit: z.number().int().optional(),
  }),
  records_add: z.strictObject({
    type: z.string(),
    fields: fieldsSchema,
    goalId: z.string().nullable().optional(),
  }),
} satisfies Record<PanelToolName, z.ZodType>;

/** Маха ключовете без стойност: входът за данните различава „няма го“ от `undefined`. */
function defined<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

const run: {
  [Name in PanelToolName]: (
    entry: DataEntry,
    args: z.infer<(typeof argumentSchemas)[Name]>,
  ) => Promise<unknown>;
} = {
  records_list: (entry, args) =>
    entry.list(defined({ ...args, period: args.period && defined(args.period) })),
  records_add: (entry, args) => entry.add(defined(args), "panel"),
};

type ErrorCode = Exclude<PanelToolErrorCode, "unavailable">;

const STATUS: Record<ErrorCode, 400 | 404 | 413 | 422 | 429> = {
  unknown_tool: 404,
  invalid_arguments: 400,
  invalid_query: 400,
  invalid_record: 422,
  not_found: 404,
  rate_limited: 429,
  too_large: 413,
};

export type PanelToolReply = { status: 200 | 400 | 404 | 413 | 422 | 429; body: PanelToolResponse };

function refuse(code: ErrorCode, message: string, issues: FieldIssue[] = []) {
  return { status: STATUS[code], body: { ok: false, error: { code, message, issues } } } as const;
}

function zodIssues(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.join(".") || "arguments",
    message: issue.message,
  }));
}

/** Изпълнява едно действие от панела за модула от `scope`. Никога не хвърля за лош вход. */
export async function callPanelTool(
  db: Db,
  scope: { ownerId: string; moduleId: string },
  body: unknown,
  limiter?: PanelLimiter,
): Promise<PanelToolReply> {
  // Всяка заявка се брои, и лошата: цикълът с грешка не бива да минава през проверките безкрай.
  if (limiter && !limiter.allow(`${scope.ownerId}:${scope.moduleId}`)) {
    return refuse(
      "rate_limited",
      `Панелът вика твърде често: най-много ${PANEL_REQUESTS_PER_MINUTE} заявки в минута. Опитай пак след малко.`,
    );
  }
  const request = requestSchema.safeParse(body);
  if (!request.success) {
    return refuse("invalid_arguments", "Съобщението от панела е с грешна форма.");
  }
  const { name } = request.data;
  if (!isPanelTool(name)) {
    return refuse("unknown_tool", "Панелът поиска непознато действие.");
  }
  const args = argumentSchemas[name].safeParse(request.data.arguments, {
    error: bg().localeError,
  });
  if (!args.success) {
    return refuse(
      "invalid_arguments",
      "Действието от панела е с грешни аргументи.",
      zodIssues(args.error),
    );
  }

  if (
    name === "records_add" &&
    recordBytes(request.data.arguments.fields) > PANEL_MAX_RECORD_BYTES
  ) {
    return refuse(
      "too_large",
      `Записът е твърде голям: най-много ${PANEL_MAX_RECORD_BYTES / 1024} KB.`,
    );
  }

  try {
    const entry = await openDataEntry(db, scope);
    // Името и аргументите са проверени заедно по-горе.
    const result = await (run[name] as (entry: DataEntry, args: unknown) => Promise<unknown>)(
      entry,
      args.data,
    );
    return { status: 200, body: { ok: true, result } };
  } catch (error) {
    if (error instanceof DataError) {
      return refuse(error.code, error.message, error.issues);
    }
    throw error;
  }
}

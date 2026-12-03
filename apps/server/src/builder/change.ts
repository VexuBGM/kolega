import { z } from "zod";
import type { AgentTool } from "../chat/agent.ts";
import { openDataEntry } from "../data/entry.ts";
import type { Db } from "../db/client.ts";
import type { SpecDraft } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import type { ModuleSpec } from "../modules/spec.ts";

/**
 * Промяна и отмяна на готов колега (#64): разликата между две спецификации, проверката
 * ѝ спрямо записите и tools, с които колегата вика строителя.
 */

/** С този tool колегата започва промяна на себе си. */
export const CHANGE_TOOL = "change_colleague";
/** С този tool колегата връща предишната си версия, след потвърждение. */
export const REVERT_TOOL = "revert_colleague";

type Scope = { ownerId: string; moduleId: string };

/** Tools на колегата в главния чат: промяна и отмяна. И двата предават хода на строителя. */
export function changeTools(): Record<string, AgentTool> {
  return {
    [CHANGE_TOOL]: {
      description: t.builder.change.changeTool,
      inputSchema: z.strictObject({
        request: z.string().trim().min(1).max(500),
        summary: z.string().trim().min(1).max(120),
      }),
      final: true,
      execute: async () => ({ ok: true }),
    },
    [REVERT_TOOL]: {
      description: t.builder.change.revertTool,
      inputSchema: z.strictObject({}),
      final: true,
      execute: async () => ({ ok: true }),
    },
  };
}

/** Черновата за строителя от готовата спецификация: и връзките остават. */
export function draftOf(spec: ModuleSpec): SpecDraft {
  return {
    name: spec.name,
    description: spec.description,
    recordTypes: spec.recordTypes,
    links: spec.links,
    purposes: spec.purposes,
    instructions: spec.instructions,
    panel: spec.panel,
  };
}

type Field = ModuleSpec["recordTypes"][number]["fields"][number];

/** Полето е същото, ако името и видът му са същите. Друг вид е махнато и добавено поле. */
const sameField = (a: Field, b: Field) => a.name === b.name && a.type === b.type;

export type SpecDiff = {
  addedTypes: ModuleSpec["recordTypes"];
  removedTypes: string[];
  addedFields: { type: string; field: Field }[];
  removedFields: { type: string; field: string }[];
  addedPurposes: string[];
  removedPurposes: string[];
  changed: (keyof typeof t.builder.change.parts)[];
};

/** Какво се добавя и какво се маха между старата и новата спецификация. */
export function specDiff(before: ModuleSpec, after: ModuleSpec): SpecDiff {
  const oldTypes = new Map(before.recordTypes.map((type) => [type.name, type]));
  const newNames = new Set(after.recordTypes.map((type) => type.name));
  const diff: SpecDiff = {
    addedTypes: after.recordTypes.filter((type) => !oldTypes.has(type.name)),
    removedTypes: before.recordTypes
      .filter((type) => !newNames.has(type.name))
      .map((type) => type.name),
    addedFields: [],
    removedFields: [],
    addedPurposes: after.purposes.filter((purpose) => !before.purposes.includes(purpose)),
    removedPurposes: before.purposes.filter((purpose) => !after.purposes.includes(purpose)),
    changed: (["name", "description", "instructions", "panel"] as const).filter(
      (part) => before[part].trim() !== after[part].trim(),
    ),
  };
  for (const type of after.recordTypes) {
    const old = oldTypes.get(type.name);
    if (!old) {
      continue;
    }
    for (const field of type.fields) {
      if (!old.fields.some((candidate) => sameField(candidate, field))) {
        diff.addedFields.push({ type: type.name, field });
      }
    }
    for (const field of old.fields) {
      if (!type.fields.some((candidate) => sameField(candidate, field))) {
        diff.removedFields.push({ type: type.name, field: field.name });
      }
    }
  }
  return diff;
}

/** Колко видими записа има от типа и колко от тях имат стойност в полето. */
async function counter(db: Db, scope: Scope) {
  const entry = await openDataEntry(db, scope);
  return {
    ofType: async (type: string) => (await entry.list({ type, limit: 1 })).count,
    withField: async (type: string, field: string) => (await entry.withField(type, field)).length,
  };
}

/**
 * Проверката на промяната спрямо записите: ново задължително поле в тип запис, който
 * вече има записи, не може. Връща грешката с думи или нищо.
 */
export async function changeProblem(
  db: Db,
  scope: Scope,
  before: ModuleSpec,
  after: ModuleSpec,
): Promise<string | undefined> {
  const count = await counter(db, scope);
  for (const type of after.recordTypes) {
    const old = before.recordTypes.find((candidate) => candidate.name === type.name);
    if (!old) {
      continue;
    }
    for (const field of type.fields) {
      const was = old.fields.find((candidate) => sameField(candidate, field));
      if (field.required && !was?.required && (await count.ofType(type.name)) > 0) {
        return t.builder.change.requiredOnOld(type.name, field.name);
      }
    }
  }
  return undefined;
}

/** Разликата с думи за потребителя, с броя на записите, които губят стойност. */
export async function diffText(
  db: Db,
  scope: Scope,
  before: ModuleSpec,
  after: ModuleSpec,
): Promise<string> {
  const texts = t.builder.change;
  const diff = specDiff(before, after);
  const count = await counter(db, scope);
  const removed: string[] = [];
  for (const type of diff.removedTypes) {
    removed.push(texts.removedType(type, await count.ofType(type)));
  }
  for (const { type, field } of diff.removedFields) {
    removed.push(texts.removedField(type, field, await count.withField(type, field)));
  }
  return texts.diff({
    name: before.name,
    added: [
      ...diff.addedTypes.map((type) =>
        texts.newType(
          type.name,
          type.fields.map((field) => field.name),
        ),
      ),
      ...diff.addedFields.map(({ type, field }) => texts.newField(type, field.name)),
      ...diff.addedPurposes.map(texts.purpose),
    ],
    removed: [...removed, ...diff.removedPurposes.map(texts.purpose)],
    changed: diff.changed.map((part) => texts.parts[part]),
    // „Сменям панела“ не казва нищо: потребителят вижда какъв ще е новият панел.
    panel: diff.changed.includes("panel") ? after.panel : undefined,
  });
}

/**
 * След новата версия: махнатите полета изчезват от видимите записи. Всяко махане е
 * промяна в историята на записа, затова старите стойности остават там.
 */
export async function dropRemovedFields(
  db: Db,
  scope: Scope,
  before: ModuleSpec,
  after: ModuleSpec,
): Promise<void> {
  const diff = specDiff(before, after);
  const entry = await openDataEntry(db, scope);
  const patches = new Map<string, Record<string, null>>();
  for (const { type, field } of diff.removedFields) {
    for (const id of await entry.withField(type, field)) {
      patches.set(id, { ...patches.get(id), [field]: null });
    }
  }
  for (const [id, fields] of patches) {
    await entry.update(id, { fields }, "user");
  }
}

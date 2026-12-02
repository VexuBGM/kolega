import { z } from "zod";
import { t } from "../i18n/bg.ts";
import type { ModuleSpec } from "../modules/spec.ts";
import type { CatalogueEntry } from "../modules/store.ts";
import type { AgentTool } from "./agent.ts";
import { describeRecordTypes } from "./colleague-tools.ts";

/** С този tool KOLEGA предава разговора на колега от каталога. */
export const HANDOFF_TOOL = "handoff_to_colleague";
/** С този tool колегата връща разговора на KOLEGA. */
export const RETURN_TOOL = "return_to_kolega";

/** Името, с което потребителят вика главния колега. */
export const KOLEGA_NAME = "KOLEGA";

/** Tool-ът за предаване. Приема само имена от подадения каталог. */
export function handoffTool(catalogue: CatalogueEntry[]): AgentTool {
  const names = catalogue.map((entry) => entry.name) as [string, ...string[]];
  return {
    description: t.kolega.handoffTool,
    inputSchema: z.strictObject({ colleagues: z.array(z.enum(names)).min(1) }),
    final: true,
    execute: async () => ({ ok: true }),
  };
}

export function returnTool(): AgentTool {
  return {
    description: t.colleague.returnTool,
    inputSchema: z.strictObject({}),
    final: true,
    execute: async () => ({ ok: true }),
  };
}

/** Датата на този ден по часовника на сървъра, във вида ГГГГ-ММ-ДД. */
function localDate(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Инструкциите (system prompt) на колега: рамката на KOLEGA и неговите от спецификацията. */
export function colleagueInstructions(
  spec: ModuleSpec,
  options: { now: Date; canReturn: boolean },
): string {
  return t.colleague.instructions({
    name: spec.name,
    description: spec.description,
    purposes: spec.purposes,
    recordTypes: describeRecordTypes(spec),
    date: localDate(options.now),
    weekday: t.colleague.weekdays[options.now.getDay()] as string,
    own: spec.instructions,
    canReturn: options.canReturn,
  });
}

/**
 * Кого вика потребителят по име: съобщението започва с „KOLEGA“ или с името на колега
 * като цяла дума, без значение от малки и главни букви. Връща `null` за KOLEGA,
 * колегата от каталога или `undefined`, ако съобщението не започва с име.
 */
export function calledByName(
  text: string,
  catalogue: CatalogueEntry[],
): CatalogueEntry | null | undefined {
  const lower = text.trim().toLowerCase();
  const starts = (name: string) => {
    const prefix = name.toLowerCase();
    return lower.startsWith(prefix) && !/^[\p{L}\p{N}]/u.test(lower.slice(prefix.length));
  };
  if (starts(KOLEGA_NAME)) {
    return null;
  }
  // При имена, които започват еднакво, печели по-дългото.
  const called = catalogue
    .filter((entry) => starts(entry.name))
    .sort((a, b) => b.name.length - a.name.length);
  return called[0];
}

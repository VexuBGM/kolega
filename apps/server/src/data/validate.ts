import type { FieldSpec, RecordType } from "../modules/spec.ts";

export type FieldIssue = {
  field: string;
  message: string;
};

/** Истинска календарна дата във вида ГГГГ-ММ-ДД. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Връща какво не е наред със стойността за това поле или `undefined`, ако е наред. */
export function checkValue(field: FieldSpec, value: unknown): string | undefined {
  switch (field.type) {
    case "text":
      return typeof value === "string" ? undefined : "Трябва да е текст.";
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? undefined : "Трябва да е число.";
    case "boolean":
      return typeof value === "boolean" ? undefined : "Трябва да е да или не (true или false).";
    case "date":
      return isDate(value) ? undefined : "Трябва да е дата във вида ГГГГ-ММ-ДД.";
    case "choice": {
      const options = field.options ?? [];
      return typeof value === "string" && options.includes(value)
        ? undefined
        : `Трябва да е едно от: ${options.join(", ")}.`;
    }
  }
}

/**
 * Проверява полетата на запис по типа му: непознато поле, грешен тип и липсващо
 * задължително поле. Връща всички проблеми по реда на полетата в записа.
 */
export function checkFields(type: RecordType, fields: unknown): FieldIssue[] {
  if (typeof fields !== "object" || fields === null || Array.isArray(fields)) {
    return [{ field: "fields", message: "Полетата трябва да са списък от име и стойност." }];
  }
  const issues: FieldIssue[] = [];
  const specs = new Map(type.fields.map((field) => [field.name, field]));

  for (const [name, value] of Object.entries(fields)) {
    const spec = specs.get(name);
    if (!spec) {
      issues.push({ field: name, message: `Типът „${type.name}“ няма такова поле.` });
      continue;
    }
    const problem = checkValue(spec, value);
    if (problem) {
      issues.push({ field: name, message: problem });
    }
  }
  for (const spec of type.fields) {
    if (spec.required && !Object.hasOwn(fields, spec.name)) {
      issues.push({ field: spec.name, message: "Полето е задължително." });
    }
  }
  return issues;
}

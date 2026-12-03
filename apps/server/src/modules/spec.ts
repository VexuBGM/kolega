import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { bg } from "zod/locales";

/**
 * Спецификация на модула: Markdown с проверена структурирана част най-отгоре
 * (frontmatter в YAML) и свободен текст отдолу (#13, ADR 0001).
 *
 * Ключовете в структурираната част са на английски и не зависят от езика на
 * продукта. Имената на типовете записи и на полетата са каквито ги е казал потребителят.
 */

export const FIELD_TYPES = ["text", "number", "date", "boolean", "choice"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export type FieldSpec = {
  name: string;
  type: FieldType;
  required: boolean;
  /** Само за поле с избор: позволените стойности. */
  options?: string[] | undefined;
};

export type RecordType = {
  name: string;
  fields: FieldSpec[];
};

export const GOAL_STATUSES = ["active", "done", "dropped"] as const;

/**
 * Целта е вграден тип запис, който всеки модул има (ADR 0002). Не се описва в спецификацията.
 * Напредъкът не се пази в целта, а се смята от записите, които сочат към нея:
 * `target` е колко трябва да се събере, а `measureType` и `measureField` казват
 * кое числово поле на кой тип запис се сумира.
 */
export const GOAL_TYPE: RecordType = {
  name: "goal",
  fields: [
    { name: "name", type: "text", required: true },
    { name: "deadline", type: "date", required: false },
    { name: "status", type: "choice", required: true, options: [...GOAL_STATUSES] },
    { name: "target", type: "number", required: false },
    { name: "measureType", type: "text", required: false },
    { name: "measureField", type: "text", required: false },
  ],
};

/** Заглавията на разделите в свободния текст. Единственото място, което зависи от езика. */
const SECTIONS = {
  purposes: "Предназначение",
  instructions: "Инструкции",
  panel: "Панел",
} as const;

type SectionKey = keyof typeof SECTIONS;

const nameSchema = z.string().trim().min(1).max(60);

const fieldSchema = z
  .strictObject({
    name: nameSchema,
    type: z.enum(FIELD_TYPES),
    required: z.boolean().default(false),
    options: z.array(nameSchema).min(1).optional(),
  })
  .superRefine((field, ctx) => {
    if (field.type === "choice" && !field.options) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Поле с избор (choice) иска списък с възможности.",
      });
    }
    if (field.type !== "choice" && field.options) {
      ctx.addIssue({
        code: "custom",
        path: ["options"],
        message: "Възможности има само поле с избор (choice).",
      });
    }
  });

/** Отбелязва всяко име, което вече се е срещнало по-нагоре в списъка. */
function refineUniqueNames(
  items: { name: string }[],
  ctx: z.RefinementCtx,
  pathOf: (index: number) => (string | number)[],
  message: string,
) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.name)) {
      ctx.addIssue({ code: "custom", path: pathOf(index), message });
    }
    seen.add(item.name);
  });
}

const recordTypeSchema = z
  .strictObject({
    name: nameSchema.refine((name) => name !== GOAL_TYPE.name, {
      message: `Името „${GOAL_TYPE.name}“ е заето от вградения тип запис за цел.`,
    }),
    fields: z.array(fieldSchema).min(1),
  })
  .superRefine((type, ctx) => {
    refineUniqueNames(
      type.fields,
      ctx,
      (index) => ["fields", index, "name"],
      "В този тип запис вече има поле с това име.",
    );
  });

const linkSchema = z.strictObject({
  colleague: nameSchema,
  purpose: z.string().trim().min(1).max(300),
});

const specSchema = z.strictObject({
  name: nameSchema,
  description: z.string().trim().min(1).max(300),
  recordTypes: z
    .array(recordTypeSchema)
    .default([])
    .superRefine((types, ctx) => {
      refineUniqueNames(types, ctx, (index) => [index, "name"], "Вече има тип запис с това име.");
    }),
  links: z.array(linkSchema).default([]),
  purposes: z
    .array(z.string().min(1))
    .min(1, `Трябва поне едно предназначение в раздел „# ${SECTIONS.purposes}“.`),
  instructions: z.string(),
  panel: z.string(),
});

export type ModuleSpec = z.infer<typeof specSchema>;

export type SpecIssue = {
  /** Кое поле е грешно, например `recordTypes[0].fields[1].type`. */
  path: string;
  message: string;
};

export class SpecError extends Error {
  readonly issues: SpecIssue[];

  constructor(issues: SpecIssue[]) {
    const list = issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    super(`Спецификацията е невалидна. ${list}`);
    this.name = "SpecError";
    this.issues = issues;
  }
}

function formatPath(path: PropertyKey[]): string {
  return path.reduce<string>((text, part) => {
    if (typeof part === "number") {
      return `${text}[${part}]`;
    }
    return text === "" ? String(part) : `${text}.${String(part)}`;
  }, "");
}

function splitFrontmatter(markdown: string): { yaml: string; body: string } | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(markdown.trimStart());
  return match ? { yaml: match[1] ?? "", body: match[2] ?? "" } : undefined;
}

/** Реже свободния текст на раздели по заглавията от първо ниво (`# Име`). */
function readSections(body: string, issues: SpecIssue[]): Record<SectionKey, string> {
  const keyOf = new Map<string, SectionKey>(
    Object.entries(SECTIONS).map(([key, title]) => [title, key as SectionKey]),
  );
  const texts: Partial<Record<SectionKey, string[]>> = {};
  let current: string[] | undefined;

  for (const line of body.split(/\r?\n/)) {
    const heading = /^#\s+(.+?)\s*$/.exec(line);
    if (!heading) {
      if (current) {
        current.push(line);
      } else if (line.trim() !== "") {
        issues.push({
          path: "body",
          message: `Свободният текст започва с раздел, например „# ${SECTIONS.purposes}“.`,
        });
        current = [];
      }
      continue;
    }
    const title = heading[1] as string;
    const key = keyOf.get(title);
    current = [];
    if (!key) {
      const known = Object.values(SECTIONS).join(", ");
      issues.push({ path: title, message: `Непознат раздел. Разделите са: ${known}.` });
    } else if (texts[key]) {
      issues.push({ path: title, message: "Разделът се среща два пъти." });
    } else {
      texts[key] = current;
    }
  }

  const textOf = (key: SectionKey) => (texts[key] ?? []).join("\n").trim();
  return {
    purposes: textOf("purposes"),
    instructions: textOf("instructions"),
    panel: textOf("panel"),
  };
}

/** Всеки ред от списък е едно предназначение. Текст без списък е едно предназначение. */
function readPurposes(text: string): string[] {
  const bullets = [...text.matchAll(/^\s*[-*]\s+(.+?)\s*$/gm)].map((match) => match[1] as string);
  if (bullets.length > 0) {
    return bullets;
  }
  return text === "" ? [] : [text];
}

/** Чете и проверява спецификация. При грешка хвърля `SpecError` с грешните полета. */
export function parseModuleSpec(markdown: string): ModuleSpec {
  const parts = splitFrontmatter(markdown);
  if (!parts) {
    throw new SpecError([
      {
        path: "frontmatter",
        message: "Спецификацията започва със структурирана част между два реда „---“.",
      },
    ]);
  }

  let frontmatter: unknown;
  try {
    frontmatter = parseYaml(parts.yaml);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SpecError([{ path: "frontmatter", message: `YAML не се чете: ${reason}` }]);
  }
  if (typeof frontmatter !== "object" || frontmatter === null || Array.isArray(frontmatter)) {
    throw new SpecError([
      { path: "frontmatter", message: "Структурираната част трябва да е списък от ключове." },
    ]);
  }

  const issues: SpecIssue[] = [];
  const sections = readSections(parts.body, issues);
  const result = specSchema.safeParse(
    {
      ...frontmatter,
      purposes: readPurposes(sections.purposes),
      instructions: sections.instructions,
      panel: sections.panel,
    },
    { error: bg().localeError },
  );

  if (!result.success) {
    for (const issue of result.error.issues) {
      if (issue.code === "unrecognized_keys") {
        for (const key of issue.keys) {
          issues.push({ path: formatPath([...issue.path, key]), message: "Непознат ключ." });
        }
      } else {
        issues.push({ path: formatPath(issue.path), message: issue.message });
      }
    }
  }
  if (issues.length > 0 || !result.success) {
    throw new SpecError(issues);
  }
  return result.data;
}

/**
 * Обратното на `parseModuleSpec`: Markdown от частите на спецификацията. Не проверява нищо;
 * липсваща или грешна част се хваща после от `parseModuleSpec`.
 */
export function renderModuleSpec(parts: {
  name?: string | undefined;
  description?: string | undefined;
  recordTypes?: unknown[] | undefined;
  links?: unknown[] | undefined;
  purposes?: string[] | undefined;
  instructions?: string | undefined;
  panel?: string | undefined;
}): string {
  const frontmatter = Object.fromEntries(
    Object.entries({
      name: parts.name,
      description: parts.description,
      recordTypes: parts.recordTypes,
      links: parts.links,
    }).filter(([, value]) => value !== undefined),
  );
  const purposes = (parts.purposes ?? []).map((purpose) => `- ${purpose}`).join("\n");
  return [
    "---",
    stringifyYaml(frontmatter).trimEnd(),
    "---",
    "",
    `# ${SECTIONS.purposes}`,
    "",
    purposes,
    "",
    `# ${SECTIONS.instructions}`,
    "",
    parts.instructions ?? "",
    "",
    `# ${SECTIONS.panel}`,
    "",
    parts.panel ?? "",
    "",
  ].join("\n");
}

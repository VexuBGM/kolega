import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { modules, moduleVersions } from "../db/schema.ts";
import { type ModuleSpec, parseModuleSpec } from "./spec.ts";

export type LoadedModule = {
  moduleId: string;
  version: number;
  spec: ModuleSpec;
};

/**
 * Зарежда модул от готов файл със спецификация: проверява я и я записва като версия 1
 * на нов модул, по желание заедно с кода на панела. Невалидна спецификация хвърля `SpecError` и нищо не се записва.
 */
export async function loadModuleSpec(
  db: Db,
  input: { ownerId: string; markdown: string; panelSource?: string | undefined },
): Promise<LoadedModule> {
  const spec = parseModuleSpec(input.markdown);
  const moduleId = randomUUID();
  const version = 1;

  await db.transaction(async (tx) => {
    await tx.insert(modules).values({
      id: moduleId,
      ownerId: input.ownerId,
      name: spec.name,
      currentVersion: version,
    });
    await tx.insert(moduleVersions).values({
      id: randomUUID(),
      ownerId: input.ownerId,
      moduleId,
      version,
      specMarkdown: input.markdown,
      panelSource: input.panelSource ?? null,
    });
  });

  return { moduleId, version, spec };
}

/**
 * Текущата версия на модула. Няма я, ако модулът не съществува, е на друг собственик
 * или е в кошчето.
 */
export async function currentSpec(
  db: Db,
  scope: { ownerId: string; moduleId: string },
): Promise<{ version: number; spec: ModuleSpec } | undefined> {
  const [row] = await db
    .select({ version: moduleVersions.version, specMarkdown: moduleVersions.specMarkdown })
    .from(modules)
    .innerJoin(
      moduleVersions,
      and(
        eq(moduleVersions.moduleId, modules.id),
        eq(moduleVersions.version, modules.currentVersion),
      ),
    )
    .where(
      and(
        eq(modules.id, scope.moduleId),
        eq(modules.ownerId, scope.ownerId),
        isNull(modules.deletedAt),
      ),
    );

  return row ? { version: row.version, spec: parseModuleSpec(row.specMarkdown) } : undefined;
}

/** Един ред от каталога на модулите: само името и краткото описание (#9). */
export type CatalogueEntry = {
  moduleId: string;
  name: string;
  description: string;
};

/**
 * Каталогът на модулите на собственика по реда на създаване. Това е всичко, което KOLEGA
 * знае за колегите; инструкциите и типовете записи се зареждат чак при предаване.
 * Колегите в кошчето ги няма.
 */
export async function listCatalogue(db: Db, ownerId: string): Promise<CatalogueEntry[]> {
  const rows = await db
    .select({ moduleId: modules.id, specMarkdown: moduleVersions.specMarkdown })
    .from(modules)
    .innerJoin(
      moduleVersions,
      and(
        eq(moduleVersions.moduleId, modules.id),
        eq(moduleVersions.version, modules.currentVersion),
      ),
    )
    .where(and(eq(modules.ownerId, ownerId), isNull(modules.deletedAt)))
    .orderBy(asc(modules.createdAt), asc(modules.id));
  return rows.map((row) => {
    const { name, description } = parseModuleSpec(row.specMarkdown);
    return { moduleId: row.moduleId, name, description };
  });
}

/** Спецификацията на примерния модул „Треньор“: за тестовете и за `pnpm dev`. */
export function sampleSpecMarkdown(): string {
  return readFileSync(new URL("./samples/trenyor.md", import.meta.url), "utf8");
}

/** Зарежда примерния модул, ако собственикът още няма модул с това име. */
export async function ensureSampleModule(db: Db, ownerId: string): Promise<{ moduleId: string }> {
  const markdown = sampleSpecMarkdown();
  const { name } = parseModuleSpec(markdown);
  const [existing] = await db
    .select({ id: modules.id })
    .from(modules)
    .where(and(eq(modules.ownerId, ownerId), eq(modules.name, name)));
  if (existing) {
    return { moduleId: existing.id };
  }
  const loaded = await loadModuleSpec(db, { ownerId, markdown });
  return { moduleId: loaded.moduleId };
}

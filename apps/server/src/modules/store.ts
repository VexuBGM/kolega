import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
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
 * на нов модул. Невалидна спецификация хвърля `SpecError` и нищо не се записва.
 */
export async function loadModuleSpec(
  db: Db,
  input: { ownerId: string; markdown: string },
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
    });
  });

  return { moduleId, version, spec };
}

/** Текущата версия на модула. Няма я, ако модулът не съществува или е на друг собственик. */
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
    .where(and(eq(modules.id, scope.moduleId), eq(modules.ownerId, scope.ownerId)));

  return row ? { version: row.version, spec: parseModuleSpec(row.specMarkdown) } : undefined;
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

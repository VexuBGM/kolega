import { randomUUID } from "node:crypto";
import type { ModuleVersion, ModuleVersionsResponse } from "@kolega/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { modules, moduleVersions } from "../db/schema.ts";
import { parseModuleSpec } from "./spec.ts";

/**
 * Версиите на колега (#64): промяната е нова версия със спецификация и код на панела,
 * отмяната само сменя коя версия е текуща. Нищо не се трие.
 */

type Scope = { ownerId: string; moduleId: string };

type VersionRow = typeof moduleVersions.$inferSelect;

/** Колегата на собственика, ако не е в кошчето. */
async function findModuleRow(db: Db, scope: Scope) {
  const [row] = await db
    .select()
    .from(modules)
    .where(
      and(
        eq(modules.id, scope.moduleId),
        eq(modules.ownerId, scope.ownerId),
        isNull(modules.deletedAt),
      ),
    );
  return row;
}

/** Всички версии на колегата от най-новата. Няма го: `undefined`. */
async function versionRows(
  db: Db,
  scope: Scope,
): Promise<{ current: number; rows: VersionRow[] } | undefined> {
  const module = await findModuleRow(db, scope);
  if (!module) {
    return undefined;
  }
  const rows = await db
    .select()
    .from(moduleVersions)
    .where(eq(moduleVersions.moduleId, scope.moduleId))
    .orderBy(desc(moduleVersions.version));
  return { current: module.currentVersion, rows };
}

/**
 * От коя версия е направена дадена. Версия без записан родител (отпреди #64) е
 * направена от предишната по номер; първата няма родител.
 */
export function parentOf(row: { version: number; parentVersion: number | null }): number | null {
  return row.parentVersion ?? (row.version > 1 ? row.version - 1 : null);
}

/**
 * Версиите, чиито записи се виждат: текущата и тези, от които е направена, назад до първата.
 * Записите на отменена версия не са в тази верига и се скриват.
 */
export function lineageOf(
  versions: { version: number; parentVersion: number | null }[],
  current: number,
): number[] {
  const parents = new Map(versions.map((row) => [row.version, parentOf(row)]));
  const chain: number[] = [];
  let next: number | null | undefined = current;
  while (next !== null && next !== undefined && !chain.includes(next)) {
    chain.push(next);
    next = parents.get(next);
  }
  return chain;
}

/** Текущата версия на колегата и веригата от версии, чиито записи се виждат. */
export async function visibleVersions(
  db: Db,
  scope: Scope,
): Promise<{ current: number; lineage: number[] } | undefined> {
  const found = await versionRows(db, scope);
  return found && { current: found.current, lineage: lineageOf(found.rows, found.current) };
}

/** Една версия на колегата. */
export async function findVersion(
  db: Db,
  scope: Scope,
  version: number,
): Promise<VersionRow | undefined> {
  return (await versionRows(db, scope))?.rows.find((row) => row.version === version);
}

/** Списъкът с версии за настройките: дата, кратко описание и коя е текущата. */
export async function listVersions(db: Db, scope: Scope): Promise<ModuleVersion[] | undefined> {
  const found = await versionRows(db, scope);
  return found?.rows.map((row) => ({
    version: row.version,
    summary: row.summary,
    createdAt: row.createdAt.toISOString(),
    current: row.version === found.current,
  }));
}

/**
 * Записва нова версия, направена от `parent`, и я прави текуща. Връща номера ѝ.
 * Спецификацията и кодът на панела са една версия.
 */
export async function addVersion(
  db: Db,
  scope: Scope,
  input: { markdown: string; panelSource: string | null; parent: number; summary: string },
): Promise<number> {
  const spec = parseModuleSpec(input.markdown);
  return db.transaction(async (tx) => {
    const [last] = await tx
      .select({ version: moduleVersions.version })
      .from(moduleVersions)
      .where(eq(moduleVersions.moduleId, scope.moduleId))
      .orderBy(desc(moduleVersions.version))
      .limit(1);
    const version = (last?.version ?? 0) + 1;
    await tx.insert(moduleVersions).values({
      id: randomUUID(),
      ownerId: scope.ownerId,
      moduleId: scope.moduleId,
      version,
      specMarkdown: input.markdown,
      panelSource: input.panelSource,
      parentVersion: input.parent,
      summary: input.summary,
    });
    await tx
      .update(modules)
      .set({ currentVersion: version, name: spec.name })
      .where(and(eq(modules.id, scope.moduleId), eq(modules.ownerId, scope.ownerId)));
    return version;
  });
}

/** Прави дадена версия текуща: и спецификацията, и панелът. `false`, ако няма такава. */
export async function switchVersion(db: Db, scope: Scope, version: number): Promise<boolean> {
  const row = await findVersion(db, scope, version);
  if (!row) {
    return false;
  }
  await db
    .update(modules)
    .set({ currentVersion: version, name: parseModuleSpec(row.specMarkdown).name })
    .where(and(eq(modules.id, scope.moduleId), eq(modules.ownerId, scope.ownerId)));
  return true;
}

/** Списъкът с версии и връщането на версия от настройките на колегата. */
export function versionRoutes(deps: { db: Db }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  app.get("/:moduleId/versions", async (c) => {
    const versions = await listVersions(deps.db, { ownerId, moduleId: c.req.param("moduleId") });
    if (!versions) {
      return c.json({ error: "Няма такъв колега." }, 404);
    }
    return c.json({ versions } satisfies ModuleVersionsResponse);
  });

  app.post("/:moduleId/versions/:version/restore", async (c) => {
    const version = Number(c.req.param("version"));
    const scope = { ownerId, moduleId: c.req.param("moduleId") };
    if (!Number.isSafeInteger(version) || !(await switchVersion(deps.db, scope, version))) {
      return c.json({ error: "Няма такава версия." }, 404);
    }
    return c.body(null, 204);
  });

  return app;
}

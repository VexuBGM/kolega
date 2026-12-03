import { readFileSync } from "node:fs";
import type { ModuleSummary } from "@kolega/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { modules, moduleVersions } from "../db/schema.ts";
import { parseModuleSpec } from "../modules/spec.ts";
import { type PanelBuilder, panelBuildKey } from "./build.ts";

/**
 * Панелът при версията на модула: кодът му и събраният от него HTML. Събраното се
 * пази в базата и се събира наново само когато кодът или сборката се сменят.
 */

type Scope = { ownerId: string; moduleId: string };

export type OpenedPanel =
  | { status: "none" }
  | { status: "ready"; key: string; html: string }
  | { status: "error"; message: string };

const currentVersion = and(
  eq(moduleVersions.moduleId, modules.id),
  eq(moduleVersions.version, modules.currentVersion),
);

/** Колегата на собственика. Колега в кошчето го няма (#67). */
const inScope = (scope: Scope) =>
  and(
    eq(modules.id, scope.moduleId),
    eq(modules.ownerId, scope.ownerId),
    isNull(modules.deletedAt),
  );

const toSummary = (row: { id: string; name: string; specMarkdown: string }): ModuleSummary => ({
  id: row.id,
  name: row.name,
  description: parseModuleSpec(row.specMarkdown).description,
});

const summaryColumns = {
  id: modules.id,
  name: modules.name,
  specMarkdown: moduleVersions.specMarkdown,
};

/** Колегите на собственика по реда, в който са създадени, без тези в кошчето. */
export async function listModules(db: Db, ownerId: string): Promise<ModuleSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(modules)
    .innerJoin(moduleVersions, currentVersion)
    .where(and(eq(modules.ownerId, ownerId), isNull(modules.deletedAt)))
    .orderBy(asc(modules.createdAt), asc(modules.id));
  return rows.map(toSummary);
}

export async function findModule(db: Db, scope: Scope): Promise<ModuleSummary | undefined> {
  const [row] = await db
    .select(summaryColumns)
    .from(modules)
    .innerJoin(moduleVersions, currentVersion)
    .where(inScope(scope));
  return row && toSummary(row);
}

async function currentVersionId(db: Db, scope: Scope): Promise<string | undefined> {
  const [row] = await db
    .select({ id: moduleVersions.id })
    .from(modules)
    .innerJoin(moduleVersions, currentVersion)
    .where(inScope(scope));
  return row?.id;
}

/** Слага кода на панела при текущата версия на модула. Старата сборка отпада. */
export async function setPanelSource(db: Db, scope: Scope, source: string): Promise<void> {
  const versionId = await currentVersionId(db, scope);
  if (!versionId) {
    throw new Error("Няма такъв модул.");
  }
  await db
    .update(moduleVersions)
    .set({ panelSource: source, panelHtml: null, panelBuildKey: null, panelBuildError: null })
    .where(eq(moduleVersions.id, versionId));
}

/** Кодът на панела на примерния модул „Треньор“, написан на ръка. */
export function samplePanelSource(): string {
  return readFileSync(new URL("../modules/samples/trenyor.panel.tsx", import.meta.url), "utf8");
}

/** Дава на примерния модул панела му, ако го няма или кодът във файла е сменен. */
export async function ensureSamplePanel(db: Db, scope: Scope): Promise<void> {
  const source = samplePanelSource();
  const [row] = await db
    .select({ panelSource: moduleVersions.panelSource })
    .from(modules)
    .innerJoin(moduleVersions, currentVersion)
    .where(inScope(scope));
  if (row && row.panelSource !== source) {
    await setPanelSource(db, scope, source);
  }
}

/** Сборките, които вървят в момента: две отваряния наведнъж не събират два пъти. */
const building = new Map<string, Promise<OpenedPanel>>();

/**
 * Панелът на модула, готов за показване. Събира го само ако записаното в базата
 * не е от същия код и същата сборка. Връща `undefined`, ако няма такъв модул.
 */
export async function openPanel(
  db: Db,
  scope: Scope,
  build: PanelBuilder,
): Promise<OpenedPanel | undefined> {
  const [row] = await db
    .select({
      versionId: moduleVersions.id,
      source: moduleVersions.panelSource,
      html: moduleVersions.panelHtml,
      buildKey: moduleVersions.panelBuildKey,
      buildError: moduleVersions.panelBuildError,
    })
    .from(modules)
    .innerJoin(moduleVersions, currentVersion)
    .where(inScope(scope));
  if (!row) {
    return undefined;
  }
  if (row.source === null) {
    return { status: "none" };
  }

  const key = await panelBuildKey(row.source);
  if (row.buildKey === key) {
    if (row.html !== null) {
      return { status: "ready", key, html: row.html };
    }
    if (row.buildError !== null) {
      return { status: "error", message: row.buildError };
    }
  }

  const { versionId, source } = row;
  const running = `${versionId}:${key}`;
  let pending = building.get(running);
  if (!pending) {
    pending = (async (): Promise<OpenedPanel> => {
      const built = await build(source);
      await db
        .update(moduleVersions)
        .set({
          panelHtml: built.ok ? built.html : null,
          panelBuildKey: key,
          panelBuildError: built.ok ? null : built.error,
        })
        .where(eq(moduleVersions.id, versionId));
      return built.ok
        ? { status: "ready", key, html: built.html }
        : { status: "error", message: built.error };
    })().finally(() => building.delete(running));
    building.set(running, pending);
  }
  return pending;
}

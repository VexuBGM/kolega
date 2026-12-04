import type { TrashEntry, TrashResponse } from "@kolega/shared";
import { and, asc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import {
  chatMessages,
  conversations,
  documents,
  memoryFacts,
  modules,
  moduleVersions,
  proposals,
  recordChanges,
  records,
} from "../db/schema.ts";

/**
 * Кошчето за колеги (#67). Изтритият колега остава с всичките си данни и може да се върне.
 * След `TRASH_DAYS` дни се трие завинаги: модулът, версиите, записите с историята им,
 * паметта му, предложенията от и към него (#66), съобщенията, които е писал или са
 * в отделния му чат, и документите му (редовете тук, файловете с `removeFiles`).
 */
export const TRASH_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

type Scope = { ownerId: string; moduleId: string };

const purgeAt = (deletedAt: Date) => new Date(deletedAt.getTime() + TRASH_DAYS * DAY_MS);

/** Мести колегата в кошчето. Връща дали е имало такъв колега извън кошчето. */
export async function trashModule(db: Db, scope: Scope, now: Date): Promise<boolean> {
  const rows = await db
    .update(modules)
    .set({ deletedAt: now })
    .where(
      and(
        eq(modules.id, scope.moduleId),
        eq(modules.ownerId, scope.ownerId),
        isNull(modules.deletedAt),
      ),
    )
    .returning({ id: modules.id });
  return rows.length > 0;
}

/** Връща колегата от кошчето. Връща дали е имало такъв колега в кошчето. */
export async function restoreModule(db: Db, scope: Scope): Promise<boolean> {
  const rows = await db
    .update(modules)
    .set({ deletedAt: null })
    .where(
      and(
        eq(modules.id, scope.moduleId),
        eq(modules.ownerId, scope.ownerId),
        isNotNull(modules.deletedAt),
      ),
    )
    .returning({ id: modules.id });
  return rows.length > 0;
}

/** Колегите на собственика в кошчето, първо изтритите най-рано. */
export async function listTrash(db: Db, ownerId: string): Promise<TrashEntry[]> {
  const rows = await db
    .select({ id: modules.id, name: modules.name, deletedAt: modules.deletedAt })
    .from(modules)
    .where(and(eq(modules.ownerId, ownerId), isNotNull(modules.deletedAt)))
    .orderBy(asc(modules.deletedAt), asc(modules.id));
  return rows.map((row) => {
    const deletedAt = row.deletedAt as Date;
    return {
      id: row.id,
      name: row.name,
      deletedAt: deletedAt.toISOString(),
      purgeAt: purgeAt(deletedAt).toISOString(),
    };
  });
}

/**
 * Трие завинаги колегите, стояли в кошчето над `TRASH_DAYS` дни, на всички собственици.
 * Връща колко колеги са изтрити.
 */
export async function purgeTrash(
  db: Db,
  now: Date,
  files?: { removeFiles(ids: string[]): Promise<void> },
): Promise<number> {
  const cutoff = new Date(now.getTime() - TRASH_DAYS * DAY_MS);
  let documentIds: string[] = [];
  const purged = await db.transaction(async (tx) => {
    const expired = await tx
      .select({ id: modules.id })
      .from(modules)
      .where(and(isNotNull(modules.deletedAt), lt(modules.deletedAt, cutoff)));
    const ids = expired.map((row) => row.id);
    if (ids.length === 0) {
      return 0;
    }
    await tx.delete(recordChanges).where(inArray(recordChanges.moduleId, ids));
    await tx.delete(records).where(inArray(records.moduleId, ids));
    await tx.delete(memoryFacts).where(inArray(memoryFacts.moduleId, ids));
    // Предложенията от и към колегата (#66).
    await tx
      .delete(proposals)
      .where(or(inArray(proposals.fromModuleId, ids), inArray(proposals.toModuleId, ids)));
    const removed = await tx
      .delete(documents)
      .where(or(inArray(documents.moduleId, ids), inArray(documents.chat, ids)))
      .returning({ id: documents.id });
    documentIds = removed.map((row) => row.id);
    await tx
      .delete(chatMessages)
      .where(or(inArray(chatMessages.moduleId, ids), inArray(chatMessages.chatModuleId, ids)));
    await tx.delete(conversations).where(inArray(conversations.chat, ids));
    await tx.delete(moduleVersions).where(inArray(moduleVersions.moduleId, ids));
    await tx.delete(modules).where(inArray(modules.id, ids));
    return ids.length;
  });
  // Файловете се трият чак когато редовете ги няма: при грешка няма ред без файл.
  await files?.removeFiles(documentIds);
  return purged;
}

/** Колко често сървърът проверява за колеги с изтекъл срок в кошчето. */
export const PURGE_INTERVAL_MS = 60 * 60 * 1000;

const trashRequest = z.strictObject({ moduleId: z.string().min(1) });

/** Кошчето в настройките: изтриване на колега, списък и връщане. */
export function trashRoutes(deps: {
  db: Db;
  now: () => Date;
  documents?: { removeFiles(ids: string[]): Promise<void> } | undefined;
}) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  app.get("/", async (c) => {
    await purgeTrash(deps.db, deps.now(), deps.documents);
    return c.json({ modules: await listTrash(deps.db, ownerId) } satisfies TrashResponse);
  });

  app.post("/", async (c) => {
    const body = trashRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) {
      return c.json({ error: "invalid-request" }, 400);
    }
    const moved = await trashModule(deps.db, { ownerId, moduleId: body.data.moduleId }, deps.now());
    return moved ? c.body(null, 204) : c.json({ error: "not-found" }, 404);
  });

  app.post("/:moduleId/restore", async (c) => {
    const restored = await restoreModule(deps.db, { ownerId, moduleId: c.req.param("moduleId") });
    return restored ? c.body(null, 204) : c.json({ error: "not-found" }, 404);
  });

  return app;
}

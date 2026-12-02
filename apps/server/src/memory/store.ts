import type { MemoryFact, MemoryResponse } from "@kolega/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { memoryFacts } from "../db/schema.ts";
import { listCatalogue } from "../modules/store.ts";

/** Чия е паметта: на собственика и на колега (`moduleId`) или общата на KOLEGA (`null`). */
export type MemoryScope = { ownerId: string; moduleId: string | null };

/** Най-дългият факт. Паметта е за кратки факти, не за бележки. */
export const MAX_FACT_LENGTH = 300;

type Row = typeof memoryFacts.$inferSelect;

function toFact(row: Row): MemoryFact {
  return { id: row.id, text: row.text, createdAt: row.createdAt.toISOString() };
}

function ofScope(scope: MemoryScope) {
  return and(
    eq(memoryFacts.ownerId, scope.ownerId),
    scope.moduleId === null
      ? isNull(memoryFacts.moduleId)
      : eq(memoryFacts.moduleId, scope.moduleId),
    isNull(memoryFacts.deletedAt),
  );
}

/** Записва факт в паметта. Същият факт втори път не се добавя пак. */
export async function addFact(db: Db, scope: MemoryScope, text: string): Promise<MemoryFact> {
  const fact = text.trim();
  const existing = (await listFacts(db, scope)).find((entry) => entry.text === fact);
  if (existing) {
    return existing;
  }
  const rows = await db
    .insert(memoryFacts)
    .values({ ownerId: scope.ownerId, moduleId: scope.moduleId, text: fact })
    .returning();
  return toFact(rows[0] as Row);
}

/** Неизтритите факти от една памет по реда на записване. */
export async function listFacts(db: Db, scope: MemoryScope): Promise<MemoryFact[]> {
  const rows = await db
    .select()
    .from(memoryFacts)
    .where(ofScope(scope))
    .orderBy(asc(memoryFacts.id));
  return rows.map(toFact);
}

/** Цялата памет на собственика за настройките: общата и тази на всеки негов колега. */
export async function listMemory(db: Db, ownerId: string): Promise<MemoryResponse> {
  const catalogue = await listCatalogue(db, ownerId);
  const [kolega, ...colleagues] = await Promise.all([
    listFacts(db, { ownerId, moduleId: null }),
    ...catalogue.map((entry) => listFacts(db, { ownerId, moduleId: entry.moduleId })),
  ]);
  return {
    kolega: kolega ?? [],
    colleagues: catalogue.map((entry, index) => ({
      colleague: { id: entry.moduleId, name: entry.name },
      facts: colleagues[index] ?? [],
    })),
  };
}

/** Изтрива факт на собственика. Връща дали е имало такъв факт за триене. */
export async function deleteFact(db: Db, ownerId: string, id: number): Promise<boolean> {
  const rows = await db
    .update(memoryFacts)
    .set({ deletedAt: new Date() })
    .where(
      and(eq(memoryFacts.id, id), eq(memoryFacts.ownerId, ownerId), isNull(memoryFacts.deletedAt)),
    )
    .returning({ id: memoryFacts.id });
  return rows.length > 0;
}

import type { ChatMessage } from "@kolega/shared";
import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { chatMessages } from "../db/schema.ts";
import { INTRO_MESSAGE } from "./kolega.ts";

type Row = typeof chatMessages.$inferSelect;

function toMessage(row: Row): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Целият разговор на собственика по реда на писане. */
export async function listMessages(db: Db, ownerId: string): Promise<ChatMessage[]> {
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.ownerId, ownerId))
    .orderBy(asc(chatMessages.id));
  return rows.map(toMessage);
}

export async function addMessage(
  db: Db,
  ownerId: string,
  role: ChatMessage["role"],
  text: string,
): Promise<ChatMessage> {
  const rows = await db.insert(chatMessages).values({ ownerId, role, text }).returning();
  return toMessage(rows[0] as Row);
}

/**
 * Разговорът за показване. При празна база първо записва представянето на KOLEGA,
 * точно веднъж: заключването пази от две едновременни първи отваряния.
 */
export async function openChat(db: Db, ownerId: string): Promise<ChatMessage[]> {
  const existing = await listMessages(db, ownerId);
  if (existing.length > 0) {
    return existing;
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${ownerId}`}))`);
    const current = await listMessages(tx, ownerId);
    if (current.length > 0) {
      return current;
    }
    return [await addMessage(tx, ownerId, "assistant", INTRO_MESSAGE)];
  });
}

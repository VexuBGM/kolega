import type { ChatAsk, ChatColleague, ChatConversation, ChatMessage } from "@kolega/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { BUILDER } from "../builder/names.ts";
import type { Db } from "../db/client.ts";
import { chatMessages, conversations, modules } from "../db/schema.ts";
import { INTRO_MESSAGE } from "./kolega.ts";
import { withProposals } from "./proposals.ts";

type Row = typeof chatMessages.$inferSelect;

function toMessage(row: Row, colleagueName: string | null): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    colleague:
      row.moduleId !== null && colleagueName !== null
        ? { id: row.moduleId, name: colleagueName }
        : row.buildId !== null && row.role === "assistant"
          ? BUILDER
          : null,
    ...(row.choices ? { choices: row.choices } : {}),
    ...(row.asks ? { asks: row.asks } : {}),
    ...(row.buildId !== null ? { buildId: row.buildId } : {}),
    ...(row.panelPreview !== null ? { panelPreview: row.panelPreview } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Ключът на чата в `conversations`: празен текст е главният чат. */
const chatKey = (chat: string | null) => chat ?? "";

type ConversationRow = typeof conversations.$inferSelect;

/** Колко знака от първото съобщение стават временно заглавие. */
const PREVIEW_LENGTH = 80;

function toConversation(
  row: ConversationRow,
  preview: string | null,
  current: boolean,
): ChatConversation {
  return {
    id: row.id,
    chat: row.chat === "" ? null : row.chat,
    title: row.title,
    preview: preview === null ? null : preview.replace(/\s+/g, " ").trim().slice(0, PREVIEW_LENGTH),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    current,
  };
}

/** Текущият разговор на чата: последният му. Чатът още не е започван: `undefined`. */
export async function currentConversation(
  db: Db,
  ownerId: string,
  chat: string | null,
): Promise<ConversationRow | undefined> {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.ownerId, ownerId), eq(conversations.chat, chatKey(chat))))
    .orderBy(desc(conversations.id))
    .limit(1);
  return row;
}

/** Текущият разговор на чата. Ако чатът още не е започван, го започва. */
export async function ensureConversation(
  db: Db,
  ownerId: string,
  chat: string | null,
): Promise<number> {
  const found = await currentConversation(db, ownerId, chat);
  if (found) {
    return found.id;
  }
  return db.transaction(async (tx) => {
    // Две едновременни първи съобщения не започват два разговора.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`conversation:${ownerId}:${chatKey(chat)}`}))`,
    );
    const again = await currentConversation(tx, ownerId, chat);
    if (again) {
      return again.id;
    }
    const [created] = await tx
      .insert(conversations)
      .values({ ownerId, chat: chatKey(chat) })
      .returning({ id: conversations.id });
    return (created as { id: number }).id;
  });
}

/** Разговорът с този номер, ако е на собственика и е от този чат. */
export async function findConversation(
  db: Db,
  ownerId: string,
  chat: string | null,
  id: number,
): Promise<ConversationRow | undefined> {
  const [row] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.id, id),
        eq(conversations.ownerId, ownerId),
        eq(conversations.chat, chatKey(chat)),
      ),
    );
  return row;
}

/** Началото на първото съобщение на потребителя в разговора. */
const firstUserText = sql<string | null>`(
  select "m"."text" from "chat_messages" "m"
  where "m"."conversation_id" = "conversations"."id" and "m"."role" = 'user'
  order by "m"."id" limit 1
)`;

/** Описанието на един разговор за приложението. */
export async function describeConversation(
  db: Db,
  row: ConversationRow,
): Promise<ChatConversation> {
  const [found] = await db
    .select({ preview: firstUserText })
    .from(conversations)
    .where(eq(conversations.id, row.id));
  const current = await currentConversation(db, row.ownerId, row.chat === "" ? null : row.chat);
  return toConversation(row, found?.preview ?? null, current?.id === row.id);
}

/**
 * Разговорите на собственика във всички чатове, от последно писания към най-стария (#210).
 * Влизат само разговорите, в които потребителят е писал: празен нов разговор и самото
 * представяне на KOLEGA нямат какво да покажат.
 */
export async function listConversations(db: Db, ownerId: string): Promise<ChatConversation[]> {
  const rows = await db
    .select({ conversation: conversations, preview: firstUserText })
    .from(conversations)
    .where(eq(conversations.ownerId, ownerId))
    .orderBy(desc(conversations.updatedAt), desc(conversations.id));
  const latest = new Map<string, number>();
  for (const { conversation } of rows) {
    latest.set(conversation.chat, Math.max(latest.get(conversation.chat) ?? 0, conversation.id));
  }
  return rows
    .filter((row) => row.preview !== null)
    .map((row) =>
      toConversation(
        row.conversation,
        row.preview,
        latest.get(row.conversation.chat) === row.conversation.id,
      ),
    );
}

async function selectMessages(db: Db, ownerId: string, where: ReturnType<typeof and>) {
  const rows = await db
    .select({ message: chatMessages, colleagueName: modules.name })
    .from(chatMessages)
    // Само модули на същия собственик: чужд колега не се вижда.
    .leftJoin(modules, and(eq(modules.id, chatMessages.moduleId), eq(modules.ownerId, ownerId)))
    .where(and(eq(chatMessages.ownerId, ownerId), where))
    .orderBy(asc(chatMessages.id));
  return withProposals(
    db,
    ownerId,
    rows.map((row) => toMessage(row.message, row.colleagueName)),
  );
}

/**
 * Един разговор на собственика по реда на писане, с името на колегата до всеки негов отговор.
 * `chat` е модулът на колега с отделния му чат (#67); без него е главният чат. Без
 * `conversation` е текущият разговор на чата (#210).
 */
export async function listMessages(
  db: Db,
  ownerId: string,
  chat: string | null = null,
  conversation?: number,
): Promise<ChatMessage[]> {
  const id = conversation ?? (await currentConversation(db, ownerId, chat))?.id;
  if (id === undefined) {
    return [];
  }
  return selectMessages(db, ownerId, eq(chatMessages.conversationId, id));
}

/**
 * Целият разговор за едно строене, и отпреди „Нов разговор“: строителят продължава
 * черновата от там, докъдето е стигнал.
 */
export function listBuildMessages(db: Db, ownerId: string, buildId: number) {
  return selectMessages(db, ownerId, eq(chatMessages.buildId, buildId));
}

/**
 * „Нов разговор“ (#180, #210): чатът продължава в нов, празен разговор. Старият остава и се
 * отваря от менюто. Ако текущият разговор още е празен, той си остава текущ. Паметта,
 * записите и черновите не се пипат.
 */
export async function startNewChat(db: Db, ownerId: string, chat: string | null): Promise<number> {
  const current = await currentConversation(db, ownerId, chat);
  if (current) {
    const [any] = await db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, current.id))
      .limit(1);
    if (!any) {
      return current.id;
    }
  }
  const [created] = await db
    .insert(conversations)
    .values({ ownerId, chat: chatKey(chat) })
    .returning({ id: conversations.id });
  return (created as { id: number }).id;
}

/** Записва заглавието на разговора от модела. */
export async function setConversationTitle(db: Db, id: number, title: string): Promise<void> {
  await db.update(conversations).set({ title }).where(eq(conversations.id, id));
}

/** Какво се знае за отговор освен текста: кой колега го е написал и какъв избор предлага. */
export type ReplyDetails = {
  colleague?: ChatColleague | null;
  choices?: string[];
  /** Отделният чат на колега, в който е съобщението. Без него е главният чат. */
  chat?: string | null;
  asks?: ChatAsk[];
  /** Съобщението е от разговора за строене на колега. */
  buildId?: number;
  /** Под съобщението има преглед на панела от строенето: ключът на сборката му. */
  panelPreview?: string;
  /** Разговорът, в който е съобщението (#210). Без него е текущият разговор на чата. */
  conversation?: number;
};

export async function addMessage(
  db: Db,
  ownerId: string,
  role: ChatMessage["role"],
  text: string,
  details: ReplyDetails = {},
): Promise<ChatMessage> {
  const conversationId =
    details.conversation ?? (await ensureConversation(db, ownerId, details.chat ?? null));
  const rows = await db
    .insert(chatMessages)
    .values({
      conversationId,
      ownerId,
      role,
      text,
      moduleId: details.colleague?.id ?? null,
      choices: details.choices ?? null,
      chatModuleId: details.chat ?? null,
      asks: details.asks?.length ? details.asks : null,
      buildId: details.buildId ?? null,
      panelPreview: details.panelPreview ?? null,
    })
    .returning();
  await db
    .update(conversations)
    .set({ updatedAt: new Date() })
    .where(eq(conversations.id, conversationId));
  return toMessage(rows[0] as Row, details.colleague?.name ?? null);
}

/**
 * Разговорът за показване: този с номер `conversation` или текущият. Преди първия разговор
 * в главния чат първо записва представянето на KOLEGA, точно веднъж: заключването пази от
 * две едновременни първи отваряния.
 */
export async function openChat(
  db: Db,
  ownerId: string,
  conversation?: number,
): Promise<ChatMessage[]> {
  // След „Нов разговор“ чатът е празен: представянето е само за първото отваряне.
  if (conversation !== undefined || (await currentConversation(db, ownerId, null))) {
    return listMessages(db, ownerId, null, conversation);
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${ownerId}`}))`);
    if (await currentConversation(tx, ownerId, null)) {
      return listMessages(tx, ownerId);
    }
    return [await addMessage(tx, ownerId, "assistant", INTRO_MESSAGE)];
  });
}

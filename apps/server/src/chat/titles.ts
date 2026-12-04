import { generateText } from "ai";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { chatMessages, conversations } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import type { ModelLayer } from "../models/layer.ts";
import { modelsOf } from "../models/settings.ts";
import { setConversationTitle } from "./store.ts";

/** Заглавията, които още се правят. */
const pending = new Set<Promise<void>>();

/**
 * Прави заглавието на заден план (#210): отговорът към браузъра не го чака. Менюто го взима,
 * когато дойде.
 */
export function nameConversationLater(
  deps: { db: Db; models: ModelLayer },
  ownerId: string,
  conversationId: number,
): void {
  const job = nameConversation(deps, ownerId, conversationId).catch(() => {});
  pending.add(job);
  void job.finally(() => pending.delete(job));
}

/** Чака заглавията, които още се правят. За тестовете и за спиране на сървъра. */
export async function titlesIdle(): Promise<void> {
  while (pending.size > 0) {
    await Promise.all([...pending]);
  }
}

/** Най-дългото заглавие, което се пази. */
const TITLE_MAX = 60;
/** Колко от съобщенията отиват към модела: за заглавие стига началото. */
const SOURCE_MAX = 1500;

/** Чисти отговора на модела: един ред, без кавички и точка накрая. */
export function cleanTitle(text: string): string | null {
  const line = text.trim().split("\n")[0] ?? "";
  const title = line
    .replace(/[.。]+$/, "")
    .replace(/^["'„“”«»*#\s]+|["'„“”«»*.\s]+$/g, "")
    .trim();
  return title === "" ? null : title.slice(0, TITLE_MAX).trim();
}

/**
 * Заглавието на разговора (#210): след първия отговор моделът го прави кратко, на езика на
 * потребителя. Ролята е тази на KOLEGA от настройките. Ако не стане, разговорът остава с
 * началото на първото съобщение и следващият отговор опитва пак.
 */
export async function nameConversation(
  deps: { db: Db; models: ModelLayer },
  ownerId: string,
  conversationId: number,
): Promise<void> {
  const [row] = await deps.db
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, conversationId),
        eq(conversations.ownerId, ownerId),
        isNull(conversations.title),
      ),
    );
  if (!row) {
    return;
  }
  const messages = await deps.db
    .select({ role: chatMessages.role, text: chatMessages.text })
    .from(chatMessages)
    .where(eq(chatMessages.conversationId, conversationId))
    .orderBy(asc(chatMessages.id));
  const userIndex = messages.findIndex((message) => message.role === "user");
  const reply = messages.slice(userIndex + 1).find((message) => message.role === "assistant");
  const user = messages[userIndex];
  if (userIndex < 0 || !user || !reply) {
    return;
  }
  let model: ReturnType<ModelLayer["modelFor"]>;
  try {
    model = (await modelsOf(deps.db, deps.models, ownerId)).modelFor("kolega");
  } catch {
    // Без модел за KOLEGA няма заглавие: менюто показва началото на първото съобщение.
    return;
  }
  try {
    const { text } = await generateText({
      model,
      // Заглавието не е важно колкото отговора: без повторни опити.
      maxRetries: 0,
      system: t.conversation.titleInstructions,
      prompt: t.conversation.titlePrompt(
        user.text.slice(0, SOURCE_MAX),
        reply.text.slice(0, SOURCE_MAX),
      ),
    });
    const title = cleanTitle(text);
    if (title) {
      await setConversationTitle(deps.db, conversationId, title);
    }
  } catch (error) {
    // Без заглавие менюто показва началото на първото съобщение.
    console.error("Заглавието на разговора не стана:", error);
  }
}

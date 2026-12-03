import type { ChatMessage } from "@kolega/shared";
import { type AgentUsage, runAgent } from "../chat/agent.ts";
import { KOLEGA_NAME } from "../chat/colleagues.ts";
import { t } from "../i18n/bg.ts";
import type { Model } from "../models/layer.ts";

/**
 * Разговорът на потребителя с KOLEGA и колегите, както го чете строителят. Строителят
 * го получава целия, за да знае какво потребителят иска и какво е отказал.
 */

/** Над толкова знака старата част на разговора се обобщава. Около 50 000 токена на кирилица. */
export const CONVERSATION_LIMIT = 120_000;
/** Толкова знака от края на разговора остават дума по дума и след обобщаването. */
export const CONVERSATION_KEPT = 40_000;

function line(message: ChatMessage): string {
  const who =
    message.role === "user"
      ? t.builder.conversation.user
      : (message.colleague?.name ?? KOLEGA_NAME);
  return `[${who}] ${message.text}`;
}

/**
 * Разговорът като текст. Ако е по-дълъг от `limit`, старата му част се обобщава с модела,
 * а краят остава дума по дума. Празен разговор дава празен текст.
 */
export async function conversationText(options: {
  messages: ChatMessage[];
  model: Model;
  onUsage?: ((usage: AgentUsage) => void) | undefined;
  limit?: number;
  kept?: number;
}): Promise<string> {
  const limit = options.limit ?? CONVERSATION_LIMIT;
  const kept = options.kept ?? CONVERSATION_KEPT;
  const lines = options.messages.map(line);
  const total = lines.reduce((sum, text) => sum + text.length, 0);
  if (total <= limit) {
    return lines.join("\n\n");
  }

  // От края назад: колко съобщения се събират в `kept`. Последното остава винаги.
  let from = lines.length - 1;
  let size = lines[from]?.length ?? 0;
  while (from > 0 && size + (lines[from - 1]?.length ?? 0) <= kept) {
    from -= 1;
    size += lines[from]?.length ?? 0;
  }
  // Моделът, който обобщава, също има граница: от старата част влиза само краят ѝ.
  const older = lines.slice(0, from).join("\n\n").slice(-limit);
  const reply = await runAgent({
    model: options.model,
    label: "compact",
    instructions: t.builder.conversation.compact,
    messages: [{ role: "user", content: older }],
  });
  options.onUsage?.(reply.usage);
  return [
    t.builder.conversation.summaryHeading,
    reply.text.trim(),
    "",
    t.builder.conversation.recentHeading,
    lines.slice(from).join("\n\n"),
  ].join("\n");
}

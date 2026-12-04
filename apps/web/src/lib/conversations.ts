import type { ChatConversation, ChatConversationsResponse } from "@kolega/shared";
import { useEffect, useState } from "react";
import type { ChatApi } from "./chat-api";

/** Параметърът в адреса с номера на отворения разговор (#210). Без него е текущият. */
export const CONVERSATION_PARAM = "razgovor";

/** Събитието, с което приложението научава, че списъкът с разговори се е сменил. */
const CHANGED = "kolega:conversations";

/** Разговорите във всички чатове, от последно писания към най-стария. */
export async function fetchConversations(): Promise<ChatConversation[]> {
  const response = await fetch("/api/chat/razgovori");
  if (!response.ok) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return ((await response.json()) as ChatConversationsResponse).conversations;
}

/** Казва на менюто и на списъците да заредят разговорите наново. */
export function conversationsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

/**
 * Разговорите, заредени наново при всяка промяна. Докато не са дошли: `null`. Ако не са
 * дошли заради грешка: `"failed"`.
 */
export function useConversations(
  load: () => Promise<ChatConversation[]> = fetchConversations,
): ChatConversation[] | null | "failed" {
  const [list, setList] = useState<ChatConversation[] | null | "failed">(null);
  useEffect(() => {
    let live = true;
    const reload = () => {
      load().then(
        (loaded) => live && setList(loaded),
        // Заредените преди остават; без тях списъкът казва, че не е дошъл.
        () => live && setList((previous) => (Array.isArray(previous) ? previous : "failed")),
      );
    };
    reload();
    window.addEventListener(CHANGED, reload);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, reload);
    };
  }, [load]);
  return list;
}

/** Номерът на разговора от адреса. Няма го или е невалиден: `null` (текущият). */
export function conversationFromLocation(search = window.location.search): number | null {
  const raw = new URLSearchParams(search).get(CONVERSATION_PARAM);
  return raw && /^\d+$/.test(raw) ? Number(raw) : null;
}

/** Адресът на чата с отворен разговор. Без номер е текущият разговор. */
export function withConversation(path: string, id: number | null): string {
  return id === null ? path : `${path}?${CONVERSATION_PARAM}=${id}`;
}

/** Какво се показва за разговора: заглавието, а докато го няма, началото на първото съобщение. */
export function conversationLabel(conversation: ChatConversation): string {
  return conversation.title ?? conversation.preview ?? "";
}

/** Същата връзка с чата, която след всеки отговор и нов разговор обновява списъка. */
export function announceConversations(api: ChatApi): ChatApi {
  const after =
    <T>(run: () => Promise<T>) =>
    async () => {
      try {
        return await run();
      } finally {
        conversationsChanged();
      }
    };
  return {
    load: () => api.load(),
    send: (text, onEvent) => after(() => api.send(text, onEvent))(),
    retry: (onEvent) => after(() => api.retry(onEvent))(),
    startNew: () => after(() => api.startNew())(),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Датата на разговор в изречение: „1 декември“, а от друга година и с годината. */
export function conversationDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return date.toLocaleDateString("bg-BG", {
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Кратката дата в списъка: часът днес, „вчера“, иначе денят и месецът. */
export function conversationWhen(iso: string, now = new Date(), yesterday = "вчера"): string {
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
  if (days === 0) {
    return date.toLocaleTimeString("bg-BG", { hour: "2-digit", minute: "2-digit" });
  }
  if (days === 1) {
    return yesterday;
  }
  return date.toLocaleDateString("bg-BG", {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

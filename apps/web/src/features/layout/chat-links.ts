import { BUILDER_ID, type ChatMessage, type ChatStreamEvent } from "@kolega/shared";
import type { ChatApi } from "@/lib/chat-api";

type OnEvent = (event: ChatStreamEvent) => void;

/**
 * Същата връзка с чата, която освен това казва кое е последното съобщение.
 * От него лентата на телефон знае какво да покаже, без да пипа самия чат.
 */
export function watchLast(api: ChatApi, onLast: (last: ChatMessage | undefined) => void): ChatApi {
  const relay =
    (onEvent: OnEvent): OnEvent =>
    (event) => {
      if (event.type === "user-message" || event.type === "message" || event.type === "done") {
        onLast(event.message);
      }
      onEvent(event);
    };
  return {
    async load() {
      const messages = await api.load();
      onLast(messages.at(-1));
      return messages;
    },
    send: (text, onEvent) => api.send(text, relay(onEvent)),
    retry: (onEvent) => api.retry(relay(onEvent)),
    startNew: () => api.startNew(),
  };
}

/**
 * Предаване: когато отговорът е на друг колега, води при него. Чака отговорът да свърши,
 * за да е записан, преди страницата да се смени. `current` е колегата на този екран.
 */
export function followHandoff(
  api: ChatApi,
  current: string | undefined,
  go: (moduleId: string) => void,
): ChatApi {
  async function follow(start: (onEvent: OnEvent) => Promise<void>, onEvent: OnEvent) {
    let answeredBy: string | undefined;
    await start((event) => {
      if (event.type === "done") {
        answeredBy = event.message.colleague?.id;
      }
      onEvent(event);
    });
    // Строителят няма свой екран. Докато той отговаря, оставаме където сме.
    if (answeredBy !== undefined && answeredBy !== current && answeredBy !== BUILDER_ID) {
      go(answeredBy);
    }
  }
  return {
    load: () => api.load(),
    send: (text, onEvent) => follow((relay) => api.send(text, relay), onEvent),
    retry: (onEvent) => follow((relay) => api.retry(relay), onEvent),
    startNew: () => api.startNew(),
  };
}

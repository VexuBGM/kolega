import type { ChatMessage, ChatStreamEvent } from "@kolega/shared";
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

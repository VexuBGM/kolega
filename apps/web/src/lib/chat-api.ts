import type {
  ChatHistoryResponse,
  ChatMessage,
  ChatSendRequest,
  ChatStreamEvent,
} from "@kolega/shared";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type OnEvent = (event: ChatStreamEvent) => void;

/** Връзката на чата със сървъра. Компонентът я получава отвън, за да се тества без мрежа. */
export type ChatApi = {
  /** Целият записан разговор. При празна база сървърът връща представянето на KOLEGA. */
  load(): Promise<ChatMessage[]>;
  /** Праща съобщение и подава събитията от отговора, докато идват. */
  send(text: string, onEvent: OnEvent): Promise<void>;
  /** Иска нов отговор на последното съобщение, останало без отговор. */
  retry(onEvent: OnEvent): Promise<void>;
  /** „Нов разговор“ (#180): чатът започва празен, а старите съобщения остават на сървъра. */
  startNew(): Promise<void>;
};

/**
 * Чете отговор на части (по едно събитие в JSON на ред) и подава всяко събитие веднага.
 * Хвърля грешка, ако отговорът свърши без `done` или `error`: връзката е прекъснала.
 */
async function readEvents(response: Response, onEvent: OnEvent): Promise<void> {
  if (!response.ok || !response.body) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let finished = false;

  while (true) {
    const { done, value } = await reader.read();
    buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines) {
      if (line !== "") {
        const event = JSON.parse(line) as ChatStreamEvent;
        finished ||= event.type === "done" || event.type === "error";
        onEvent(event);
      }
    }
    if (done) {
      break;
    }
  }
  if (!finished) {
    throw new Error("Отговорът прекъсна, преди да е свършил.");
  }
}

/** `base` е адресът на чата: главният или отделният чат на колега (#67). */
export function createChatApi(
  fetchImpl: Fetch = (input, init) => fetch(input, init),
  base = "/api/chat",
): ChatApi {
  return {
    async load() {
      const response = await fetchImpl(base);
      if (!response.ok) {
        throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
      }
      return ((await response.json()) as ChatHistoryResponse).messages;
    },
    async send(text, onEvent) {
      const response = await fetchImpl(`${base}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text } satisfies ChatSendRequest),
      });
      await readEvents(response, onEvent);
    },
    async retry(onEvent) {
      await readEvents(await fetchImpl(`${base}/retry`, { method: "POST" }), onEvent);
    },
    async startNew() {
      const response = await fetchImpl(`${base}/new`, { method: "POST" });
      if (!response.ok) {
        throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
      }
    },
  };
}

export const chatApi: ChatApi = createChatApi();

/** Отделният чат на колегата: своя история, общи записи и памет с главния чат. */
export const colleagueChatApi = (moduleId: string): ChatApi =>
  createChatApi(undefined, `/api/chat/kolegi/${encodeURIComponent(moduleId)}`);

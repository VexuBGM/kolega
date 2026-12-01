/** Едно съобщение в чата, както го вижда приложението. */
export type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Момент на записване във формат ISO 8601. */
  createdAt: string;
};

/** Отговорът на `GET /api/chat`: целият разговор по реда на писане. */
export type ChatHistoryResponse = {
  messages: ChatMessage[];
};

/** Тялото на `POST /api/chat/messages`. */
export type ChatSendRequest = {
  text: string;
};

/**
 * Събитията в отговора на `POST /api/chat/messages` и `POST /api/chat/retry`.
 * Идват едно по едно, всяко на отделен ред като JSON (NDJSON):
 * - `user-message`: съобщението на потребителя е записано;
 * - `text-delta`: следващото парче от отговора;
 * - `done`: отговорът е цял и е записан;
 * - `error`: моделът не успя; записаното дотук остава в историята. С `reason: "tool-calls"`
 *   причината е, че моделът не успя да извика tool правилно и след поправките.
 */
export type ChatStreamEvent =
  | { type: "user-message"; message: ChatMessage }
  | { type: "text-delta"; text: string }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; reason?: "tool-calls" };

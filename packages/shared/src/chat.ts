/** Колега, който участва в чата: модулът му и името, което стои над съобщенията му. */
export type ChatColleague = {
  id: string;
  name: string;
};

/**
 * Един въпрос между колеги в хода: кой кого е попитал. Имената са както в каталога,
 * а главният колега е `KOLEGA`.
 */
export type ChatAsk = {
  from: string;
  to: string;
};

/**
 * Предложение за запис от един колега в данните на друг (#66). Потребителят го приема
 * или отказва с бутон. `from` и `to` са имената на колегите, както са в каталога.
 */
export type ChatProposal = {
  id: number;
  from: string;
  to: string;
  /** Типът запис на собственика и полетата му. */
  type: string;
  fields: Record<string, unknown>;
  status: "pending" | "accepted" | "declined";
};

/** Тялото на `POST /api/chat/proposals/:id`. */
export type ChatProposalDecision = {
  decision: "accept" | "decline";
};

/** Отговорът на `POST /api/chat/proposals/:id`: предложението след решението. */
export type ChatProposalResponse = {
  proposal: ChatProposal;
};

/** Едно съобщение в чата, както го вижда приложението. */
export type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Кой колега е написал отговора. Без него (или `null`) отговорът е на KOLEGA. */
  colleague?: ChatColleague | null;
  /** Имена на колеги, между които KOLEGA пита потребителя да избере (бутони). */
  choices?: string[];
  /** Кои колеги са питани, докато се е писал отговорът (по реда им). */
  asks?: ChatAsk[];
  /** Предложенията за записи от този отговор: карти с „Приеми“ и „Откажи“ (#66). */
  proposals?: ChatProposal[];
  /** Строенето на колега, към което е съобщението (разговорът със строителя). */
  buildId?: number;
  /**
   * Под съобщението има преглед на панела от строенето (#63): ключът на сборката, по
   * който приложението зарежда `/api/builds/:buildId/panel`.
   */
  panelPreview?: string;
  /** Момент на записване във формат ISO 8601. */
  createdAt: string;
};

/**
 * Един разговор в чат (#210). Всеки чат (главният и отделният чат на колега) има свои
 * разговори, а „Нов разговор“ започва нов. Текущият е последният разговор на чата.
 */
export type ChatConversation = {
  id: number;
  /** Модулът на колега с отделен чат. `null` е главният чат с KOLEGA. */
  chat: string | null;
  /** Заглавието от модела след първия отговор. `null`, докато го няма. */
  title: string | null;
  /** Началото на първото съобщение на потребителя: показва се, докато няма заглавие. */
  preview: string | null;
  /** Кога е започнат, във формат ISO 8601. */
  createdAt: string;
  /** Кога е писано последно, във формат ISO 8601. */
  updatedAt: string;
  /** Това е текущият (последният) разговор на чата. */
  current: boolean;
};

/**
 * Отговорът на `GET /api/chat`: целият разговор по реда на писане. Без `?razgovor=` е
 * текущият разговор на чата.
 */
export type ChatHistoryResponse = {
  messages: ChatMessage[];
  /** Кой разговор е това. Няма го само ако в чата още не е писано. */
  conversation?: ChatConversation;
};

/**
 * Отговорът на `GET /api/chat/razgovori`: разговорите във всички чатове, в които потребителят
 * е писал, от последно писания към най-стария.
 */
export type ChatConversationsResponse = {
  conversations: ChatConversation[];
};

/** Тялото на `POST /api/chat/messages`. */
export type ChatSendRequest = {
  text: string;
};

/**
 * Събитията в отговора на `POST /api/chat/messages` и `POST /api/chat/retry`.
 * Идват едно по едно, всяко на отделен ред като JSON (NDJSON):
 * - `user-message`: съобщението на потребителя е записано;
 * - `writer`: започва ново съобщение и казва кой го пише (`null` е KOLEGA);
 * - `text-delta`: следващото парче от отговора;
 * - `asked`: колега (или KOLEGA) пита друг колега; показва се като кратък ред;
 * - `message`: записано е съобщение преди последното (казаното от KOLEGA преди предаване);
 * - `done`: отговорът е цял и е записан;
 * - `error`: моделът не успя; записаното дотук остава в историята. С `reason: "tool-calls"`
 *   причината е, че моделът не успя да извика tool правилно и след поправките.
 */
export type ChatStreamEvent =
  | { type: "user-message"; message: ChatMessage }
  | { type: "writer"; colleague: ChatColleague | null }
  | { type: "text-delta"; text: string }
  | { type: "asked"; ask: ChatAsk }
  | { type: "message"; message: ChatMessage }
  | { type: "done"; message: ChatMessage }
  | { type: "error"; reason?: "tool-calls" };

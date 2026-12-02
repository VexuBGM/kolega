import type { ChatColleague, ChatMessage } from "./chat.ts";

/** Какво приема качването на документ (#69). */
export const DOCUMENT_LIMITS = {
  /** 50 MB на файл. */
  maxBytes: 50 * 1024 * 1024,
  maxPages: 1000,
  /** Разширенията, които се приемат, с малки букви. */
  extensions: ["pdf", "docx", "jpg", "jpeg", "png", "heic", "txt", "md"],
} as const;

/**
 * - `processing`: текстът още се извлича;
 * - `ready`: колегата го чете;
 * - `failed`: текстът не можа да се извлече.
 */
export type DocumentStatus = "processing" | "ready" | "failed";

/** Един документ, както го вижда приложението. */
export type DocumentInfo = {
  id: string;
  name: string;
  status: DocumentStatus;
  /** Броят страници, когато текстът е извлечен. */
  pageCount: number | null;
  /** Колегата, на когото е документът. */
  colleague: ChatColleague | null;
  createdAt: string;
  /** Кога е изтрит. Изтритият стои в кошчето 30 дни. */
  deletedAt: string | null;
};

/** Защо качването е отказано. */
export type DocumentUploadError =
  | "no-file"
  | "format"
  | "too-big"
  | "too-many-pages"
  | "unknown-colleague";

/** Отговорът на `POST /api/documents`: новите съобщения в чата и документът, ако е приет. */
export type DocumentUploadResponse = {
  messages: ChatMessage[];
  document: DocumentInfo | null;
};

/** Отговорът на `GET /api/documents?colleague=<id>`: документите на колега и кошчето му. */
export type ColleagueDocumentsResponse = {
  colleague: ChatColleague;
  documents: DocumentInfo[];
  trash: DocumentInfo[];
};

/** Отговорът на `GET /api/documents/<id>`: документът и текстът му по страници. */
export type DocumentResponse = {
  document: DocumentInfo;
  pages: string[];
};

/** Маркерът, с който колегата посочва страница от документ: `[[doc:<id>#<страница>]]`. */
export const CITATION_PATTERN = /\[\[doc:([\w-]+)#(\d+)\]\]/g;

export function citation(documentId: string, page: number): string {
  return `[[doc:${documentId}#${page}]]`;
}

/**
 * Отговорът на `GET /api/documents/processing`: колко документа още се обработват
 * и номерът на последното съобщение в чата (колегата казва там, че документът е готов).
 */
export type DocumentsProcessingResponse = {
  count: number;
  lastMessageId: number | null;
};

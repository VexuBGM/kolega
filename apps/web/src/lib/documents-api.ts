import type {
  ColleagueDocumentsResponse,
  DocumentResponse,
  DocumentsProcessingResponse,
  DocumentUploadError,
  DocumentUploadResponse,
} from "@kolega/shared";
import { conversationsChanged } from "./conversations";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type UploadOutcome =
  | { ok: true; response: DocumentUploadResponse }
  | { ok: false; error: DocumentUploadError | "network" };

/** Връзката с документите на сървъра. Компонентите я получават отвън, за да се тестват без мрежа. */
export type DocumentsApi = {
  /** Отделният чат на колега: документите отиват при него, а съобщенията остават там. */
  chat?: string;
  /** През колко милисекунди да пита дали обработката е свършила. */
  pollMs?: number;
  /** Качва файл при колегата (`null` е KOLEGA, който пита на кого да го даде). */
  upload(file: File, colleagueId: string | null): Promise<UploadOutcome>;
  /** Колко документа още се обработват и последното съобщение в чата. */
  processing(): Promise<DocumentsProcessingResponse>;
  list(colleagueId: string): Promise<ColleagueDocumentsResponse>;
  get(id: string): Promise<DocumentResponse | null>;
  remove(id: string): Promise<void>;
  restore(id: string): Promise<void>;
};

/** Адресът на прегледа на документ, отворен на дадена страница. */
export function viewerPath(id: string, page = 1): string {
  return `/dokumenti/${encodeURIComponent(id)}?str=${page}`;
}

/** Адресът на самия файл. PDF се отваря на страницата в прегледа на браузъра. */
export function filePath(id: string, page = 1): string {
  return `/api/documents/${encodeURIComponent(id)}/file#page=${page}`;
}

async function ok(response: Response): Promise<Response> {
  if (!response.ok) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return response;
}

export function createDocumentsApi(
  fetchImpl: Fetch = (input, init) => fetch(input, init),
  options: { chat?: string; conversation?: number | null } = {},
): DocumentsApi {
  const base = "/api/documents";
  const chat = options.chat;
  // Отвореният разговор (#210): документът и въпросите за него остават там.
  const conversation = options.conversation ?? null;
  return {
    ...(chat ? { chat } : {}),
    async upload(file, colleagueId) {
      const form = new FormData();
      form.append("file", file);
      if (colleagueId) {
        form.append("colleagueId", colleagueId);
      }
      if (chat) {
        form.append("chat", chat);
      }
      if (conversation !== null) {
        form.append("conversation", String(conversation));
      }
      let response: Response;
      try {
        response = await fetchImpl(base, { method: "POST", body: form });
      } catch {
        return { ok: false, error: "network" };
      }
      if (response.status === 201) {
        const body = (await response.json()) as DocumentUploadResponse;
        // Качването пише в разговора: менюто го научава (#210).
        conversationsChanged();
        return { ok: true, response: body };
      }
      const body = (await response.json().catch(() => ({}))) as { error?: DocumentUploadError };
      return { ok: false, error: body.error ?? "network" };
    },
    async processing() {
      const query = new URLSearchParams();
      if (chat) {
        query.set("chat", chat);
      }
      if (conversation !== null) {
        query.set("razgovor", String(conversation));
      }
      const search = query.toString();
      const response = await ok(await fetchImpl(`${base}/processing${search ? `?${search}` : ""}`));
      return (await response.json()) as DocumentsProcessingResponse;
    },
    async list(colleagueId) {
      const response = await ok(
        await fetchImpl(`${base}?colleague=${encodeURIComponent(colleagueId)}`),
      );
      return (await response.json()) as ColleagueDocumentsResponse;
    },
    async get(id) {
      const response = await fetchImpl(`${base}/${encodeURIComponent(id)}`);
      if (response.status === 404) {
        return null;
      }
      return (await (await ok(response)).json()) as DocumentResponse;
    },
    async remove(id) {
      await ok(await fetchImpl(`${base}/${encodeURIComponent(id)}`, { method: "DELETE" }));
    },
    async restore(id) {
      await ok(await fetchImpl(`${base}/${encodeURIComponent(id)}/restore`, { method: "POST" }));
    },
  };
}

export const documentsApi: DocumentsApi = createDocumentsApi();

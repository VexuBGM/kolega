import type {
  ColleagueDocumentsResponse,
  DocumentResponse,
  DocumentsProcessingResponse,
  DocumentUploadError,
  DocumentUploadResponse,
} from "@kolega/shared";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type UploadOutcome =
  | { ok: true; response: DocumentUploadResponse }
  | { ok: false; error: DocumentUploadError | "network" };

/** Връзката с документите на сървъра. Компонентите я получават отвън, за да се тестват без мрежа. */
export type DocumentsApi = {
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

/** Адресът на екрана на колега. */
export function colleaguePath(id: string): string {
  return `/kolegi/${encodeURIComponent(id)}`;
}

/** Адресът на документите на колега (част от настройките му). */
export function colleagueDocumentsPath(id: string): string {
  return `${colleaguePath(id)}/dokumenti`;
}

async function ok(response: Response): Promise<Response> {
  if (!response.ok) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return response;
}

export function createDocumentsApi(
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): DocumentsApi {
  const base = "/api/documents";
  return {
    async upload(file, colleagueId) {
      const form = new FormData();
      form.append("file", file);
      if (colleagueId) {
        form.append("colleagueId", colleagueId);
      }
      let response: Response;
      try {
        response = await fetchImpl(base, { method: "POST", body: form });
      } catch {
        return { ok: false, error: "network" };
      }
      if (response.status === 201) {
        return { ok: true, response: (await response.json()) as DocumentUploadResponse };
      }
      const body = (await response.json().catch(() => ({}))) as { error?: DocumentUploadError };
      return { ok: false, error: body.error ?? "network" };
    },
    async processing() {
      const response = await ok(await fetchImpl(`${base}/processing`));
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

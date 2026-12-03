import { type ChatColleague, type ChatMessage, DOCUMENT_LIMITS } from "@kolega/shared";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { t } from "@/i18n/bg";
import type { DocumentsApi, UploadOutcome } from "@/lib/documents-api";

const ACCEPT = DOCUMENT_LIMITS.extensions.map((extension) => `.${extension}`).join(",");

type Failure = Extract<UploadOutcome, { ok: false }>["error"];

/**
 * Прикачването на документи в чата: бутонът до полето за писане и бележката над него
 * („качвам“, „обработва се“, причина за отказ). Докато има документ в обработка, пита
 * сървъра на всеки `pollMs` и щом свърши, иска разговорът да се зареди наново: там е
 * съобщението на колегата, че документът е готов.
 */
export function useDocuments(options: {
  api: DocumentsApi;
  /** На кого отива документът: колегата в разговора или KOLEGA (`null`). */
  colleague: ChatColleague | null;
  /** Докато чатът отговаря, не се качва и не се презарежда. */
  disabled: boolean;
  /**
   * Последното съобщение, което приложението има. Щом се смени, се проверява дали нещо
   * се обработва; щом сървърът има по-ново, разговорът се зарежда наново.
   */
  lastMessageId: number | undefined;
  onMessages(messages: ChatMessage[]): void;
  onReady(): void;
}): { attach: ReactNode; notice: ReactNode } {
  const { api, disabled, lastMessageId } = options;
  const pollMs = api.pollMs ?? 1500;
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [processing, setProcessing] = useState(false);
  /** Документ е станал готов, докато чатът е бил зает: презарежда се после. */
  const [readyPending, setReadyPending] = useState(false);
  const polling = useRef(false);
  const onReady = useRef(options.onReady);
  onReady.current = options.onReady;
  const known = useRef(lastMessageId);
  known.current = lastMessageId;

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Проверката дали нещо се обработва, и чакането, докато свърши. Чака само едно.
  // biome-ignore lint/correctness/useExhaustiveDependencies: lastMessageId е само повод за проверка
  useEffect(() => {
    if (disabled || polling.current) {
      return;
    }
    polling.current = true;
    async function poll() {
      const state = await api.processing().catch(() => null);
      if (!mounted.current || state === null) {
        polling.current = false;
        return;
      }
      if (state.lastMessageId !== null && state.lastMessageId > (known.current ?? 0)) {
        setReadyPending(true);
      }
      if (state.count > 0) {
        setProcessing(true);
        setTimeout(() => void poll(), pollMs);
        return;
      }
      polling.current = false;
      setProcessing(false);
    }
    void poll();
  }, [api, disabled, pollMs, lastMessageId]);

  useEffect(() => {
    if (readyPending && !disabled) {
      setReadyPending(false);
      onReady.current();
    }
  }, [readyPending, disabled]);

  async function upload(file: File) {
    setFailure(null);
    setUploading(file.name);
    const outcome = await options.api.upload(file, api.chat ?? options.colleague?.id ?? null);
    setUploading(null);
    if (!outcome.ok) {
      setFailure(outcome.error);
      return;
    }
    options.onMessages(outcome.response.messages);
    if (outcome.response.document?.status === "processing") {
      setProcessing(true);
    }
  }

  const attach = (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="attach-input"
        disabled={disabled || uploading !== null}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) {
            void upload(file);
          }
        }}
      />
      <button
        type="button"
        aria-label={t.documents.attach}
        title={t.documents.attach}
        disabled={disabled || uploading !== null}
        onClick={() => input.current?.click()}
        className="grid size-control shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-card text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-6"
        >
          <path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
        </svg>
      </button>
    </>
  );

  const notice =
    failure !== null ? (
      <p role="alert" className="pb-2 text-destructive text-sm">
        {t.documents.errors[failure]}
      </p>
    ) : uploading !== null ? (
      <p role="status" className="pb-2 text-muted-foreground text-sm">
        {t.documents.uploading(uploading)}
      </p>
    ) : processing ? (
      <p role="status" className="pb-2 text-muted-foreground text-sm">
        {t.documents.processing}
      </p>
    ) : null;

  return { attach, notice };
}

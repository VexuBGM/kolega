import type { DocumentResponse } from "@kolega/shared";
import { useEffect, useRef, useState } from "react";
import { t } from "@/i18n/bg";
import { type DocumentsApi, documentsApi, filePath } from "@/lib/documents-api";

/**
 * Прегледът на документ в приложението, отворен на дадена страница: текстът по страници,
 * а търсената е отбелязана и на екрана. Оригиналът се отваря на същата страница.
 */
export function DocumentViewer({
  id,
  page,
  api = documentsApi,
}: {
  id: string;
  page: number;
  api?: DocumentsApi;
}) {
  /** `undefined` се зарежда, `null` го няма. */
  const [loaded, setLoaded] = useState<DocumentResponse | null | undefined>(undefined);
  const target = useRef<HTMLElement>(null);

  useEffect(() => {
    let current = true;
    api.get(id).then(
      (found) => current && setLoaded(found),
      () => current && setLoaded(null),
    );
    return () => {
      current = false;
    };
  }, [api, id]);

  useEffect(() => {
    if (loaded) {
      target.current?.scrollIntoView?.({ block: "start" });
    }
  }, [loaded]);

  const document = loaded?.document;
  const notice =
    loaded === undefined
      ? t.documents.loading
      : loaded === null
        ? t.documents.notFound
        : document?.deletedAt
          ? t.documents.inTrash
          : document?.status === "processing"
            ? t.documents.notReady
            : document?.status === "failed"
              ? t.documents.failed
              : null;

  return (
    <section
      aria-label={document?.name ?? t.documents.documents}
      className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col"
    >
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2">
        <a href="/" className="font-semibold text-sm underline-offset-2 hover:underline">
          ← {t.documents.backToChat}
        </a>
        {document && (
          <a
            href={filePath(id, page)}
            target="_blank"
            rel="noreferrer"
            className="ml-auto font-semibold text-sm underline-offset-2 hover:underline"
          >
            {t.documents.openFile}
          </a>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {document && (
          <h1 className="break-words font-display font-semibold text-lg">{document.name}</h1>
        )}
        {notice && (
          <p role="status" className="mt-3 text-muted-foreground">
            {notice}
          </p>
        )}
        {notice === null &&
          loaded?.pages.map((text, index) => {
            const number = index + 1;
            const here = number === page;
            return (
              <section
                // biome-ignore lint/suspicious/noArrayIndexKey: страниците не се местят
                key={index}
                ref={here ? target : undefined}
                id={`str-${number}`}
                aria-label={t.documents.page(number)}
                aria-current={here ? "page" : undefined}
                data-testid="document-page"
                className={
                  here
                    ? "mt-4 rounded-lg border border-foreground bg-card px-3 py-2"
                    : "mt-4 rounded-lg border border-border px-3 py-2"
                }
              >
                <h2 className="font-semibold text-muted-foreground text-xs">
                  {t.documents.page(number)}
                </h2>
                <p className="mt-2 whitespace-pre-wrap break-words">{text}</p>
              </section>
            );
          })}
      </div>
    </section>
  );
}

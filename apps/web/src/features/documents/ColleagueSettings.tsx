import type { ColleagueDocumentsResponse, DocumentInfo } from "@kolega/shared";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/bg";
import { type DocumentsApi, documentsApi, viewerPath } from "@/lib/documents-api";

function Details({ document }: { document: DocumentInfo }) {
  return (
    <span className="text-muted-foreground text-sm">
      {t.documents.status[document.status]}
      {document.pageCount !== null && ` · ${t.documents.pages(document.pageCount)}`}
    </span>
  );
}

/**
 * Настройките на колега. Засега в тях са документите му: списък, триене с потвърждение
 * и кошчето, от което изтритите се връщат.
 */
export function ColleagueSettings({ id, api = documentsApi }: { id: string; api?: DocumentsApi }) {
  /** `undefined` се зарежда, `null` го няма. */
  const [data, setData] = useState<ColleagueDocumentsResponse | null | undefined>(undefined);
  /** Документът, за който се пита „Да изтрия ли?“. */
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api.list(id).then(
        (found) => setData(found),
        () => setData(null),
      ),
    [api, id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(documentId: string) {
    setConfirming(null);
    await api.remove(documentId);
    await load();
  }

  async function restore(documentId: string) {
    await api.restore(documentId);
    await load();
  }

  return (
    <section
      aria-label={data ? t.documents.settings(data.colleague.name) : t.documents.documents}
      className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col overflow-y-auto px-4 py-4"
    >
      <a href="/" className="font-semibold text-sm underline-offset-2 hover:underline">
        ← {t.documents.backToChat}
      </a>
      {data === undefined && (
        <p role="status" className="mt-4 text-muted-foreground">
          {t.documents.loading}
        </p>
      )}
      {data === null && (
        <p role="alert" className="mt-4 text-destructive">
          {t.documents.notFound}
        </p>
      )}
      {data && (
        <>
          <h2 className="mt-4 font-display font-semibold text-lg">
            {t.documents.settings(data.colleague.name)}
          </h2>

          <h3 className="mt-6 font-semibold">{t.documents.documents}</h3>
          {data.documents.length === 0 && (
            <p className="mt-2 text-muted-foreground text-sm">{t.documents.none}</p>
          )}
          <ul aria-label={t.documents.documents} className="mt-2 flex flex-col gap-2">
            {data.documents.map((document) => (
              <li
                key={document.id}
                className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={viewerPath(document.id)}
                    className="min-w-0 break-words font-semibold underline-offset-2 hover:underline"
                  >
                    {document.name}
                  </a>
                  <Details document={document} />
                  {confirming !== document.id && (
                    <Button
                      variant="ghost"
                      className="ml-auto"
                      onClick={() => setConfirming(document.id)}
                    >
                      {t.documents.remove}
                    </Button>
                  )}
                </div>
                {confirming === document.id && (
                  <div role="alertdialog" className="flex flex-wrap items-center gap-2">
                    <span className="text-sm">{t.documents.confirmRemove(document.name)}</span>
                    <Button variant="primary" onClick={() => void remove(document.id)}>
                      {t.documents.remove}
                    </Button>
                    <Button onClick={() => setConfirming(null)}>{t.documents.cancel}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>

          <h3 className="mt-6 font-semibold">{t.documents.trash}</h3>
          <p className="mt-1 text-muted-foreground text-sm">{t.documents.trashHint}</p>
          <ul aria-label={t.documents.trash} className="mt-2 flex flex-col gap-2">
            {data.trash.map((document) => (
              <li
                key={document.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2"
              >
                <span className="min-w-0 break-words">{document.name}</span>
                <Button className="ml-auto" onClick={() => void restore(document.id)}>
                  {t.documents.restore}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

import type { ColleagueDocumentsResponse, DocumentInfo, ModuleSummary } from "@kolega/shared";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { t } from "@/i18n/bg";
import { type DocumentsApi, documentsApi, viewerPath } from "@/lib/documents-api";
import { type ColleaguesApi, colleaguesApi } from "@/lib/settings-api";

function Details({ document }: { document: DocumentInfo }) {
  return (
    <span className="text-muted-foreground text-sm">
      {t.documents.status[document.status]}
      {document.pageCount !== null && ` · ${t.documents.pages(document.pageCount)}`}
    </span>
  );
}

/**
 * Документите на един колега: списък, триене с потвърждение и кошчето, от което
 * изтритите се връщат (стоят там 30 дни).
 */
export function ColleagueDocuments({ id, api = documentsApi }: { id: string; api?: DocumentsApi }) {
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

  if (!data) {
    return null;
  }
  const name = data.colleague.name;
  return (
    <Card role="region" aria-label={t.documents.ofColleague(name)}>
      <CardTitle>{name}</CardTitle>
      {data.documents.length === 0 && (
        <p className="text-muted-foreground text-sm">{t.documents.none}</p>
      )}
      <ul aria-label={t.documents.documents} className="flex flex-col gap-2">
        {data.documents.map((document) => (
          <li key={document.id} className="flex flex-col gap-2">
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
                  aria-label={t.documents.removeLabel(document.name)}
                  onClick={() => setConfirming(document.id)}
                >
                  {t.documents.remove}
                </Button>
              )}
            </div>
            {confirming === document.id && (
              <div
                role="alertdialog"
                aria-label={t.documents.removeLabel(document.name)}
                className="flex flex-col gap-2 rounded-lg bg-muted p-3"
              >
                <p>{t.documents.confirmRemove(document.name)}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => void remove(document.id)}>
                    {t.documents.remove}
                  </Button>
                  <Button onClick={() => setConfirming(null)}>{t.documents.cancel}</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {data.trash.length > 0 && (
        <>
          <p className="font-semibold text-muted-foreground text-sm">{t.documents.trash}</p>
          <ul aria-label={t.documents.trash} className="flex flex-col gap-2">
            {data.trash.map((document) => (
              <li key={document.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 break-words">{document.name}</span>
                <Button
                  className="ml-auto"
                  aria-label={t.documents.restoreLabel(document.name)}
                  onClick={() => void restore(document.id)}
                >
                  {t.documents.restore}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Документите в настройките: по колеги, всеки със своето кошче за документи. */
export function DocumentSettings({
  colleagues = colleaguesApi,
  api = documentsApi,
}: {
  colleagues?: ColleaguesApi;
  api?: DocumentsApi;
}) {
  const [list, setList] = useState<ModuleSummary[] | null>(null);

  useEffect(() => {
    let current = true;
    colleagues.list().then(
      (loaded) => current && setList(loaded),
      () => current && setList([]),
    );
    return () => {
      current = false;
    };
  }, [colleagues]);

  return (
    <>
      <h3 id="dokumenti" className="font-semibold text-lg">
        {t.documents.documents}
      </h3>
      <p className="text-muted-foreground">{t.documents.settingsIntro}</p>
      {list?.map((colleague) => (
        <ColleagueDocuments key={colleague.id} id={colleague.id} api={api} />
      ))}
    </>
  );
}

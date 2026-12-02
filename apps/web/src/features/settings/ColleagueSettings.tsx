import type { ModuleSummary, TrashEntry } from "@kolega/shared";
import { useCallback, useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { t } from "@/i18n/bg";
import { type ColleaguesApi, colleaguesApi } from "@/lib/settings-api";
import { ColleagueVersions } from "./ColleagueVersions";

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("bg-BG", { day: "numeric", month: "long", year: "numeric" });

type Lists = { colleagues: ModuleSummary[]; trash: TrashEntry[] };

/**
 * Колегите и кошчето (#67): изтриване с потвърждение и връщане от кошчето.
 * `onChange` се вика след всяко изтриване или връщане, за да се обнови и паметта.
 */
export function ColleagueSettings({
  api = colleaguesApi,
  onChange,
}: {
  api?: ColleaguesApi;
  onChange?: () => void;
}) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [failure, setFailure] = useState<"load" | "action" | null>(null);
  /** Колегата, чието изтриване чака потвърждение. */
  const [confirming, setConfirming] = useState<string | null>(null);
  /** Колегата, чиито версии са отворени (#64). */
  const [showing, setShowing] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      Promise.all([api.list(), api.trash()]).then(([colleagues, trash]) => ({ colleagues, trash })),
    [api],
  );

  useEffect(() => {
    let current = true;
    reload().then(
      (loaded) => current && setLists(loaded),
      () => current && setFailure("load"),
    );
    return () => {
      current = false;
    };
  }, [reload]);

  async function act(action: () => Promise<void>) {
    setFailure(null);
    setConfirming(null);
    try {
      await action();
      setLists(await reload());
    } catch {
      setFailure("action");
      return;
    }
    onChange?.();
  }

  return (
    <>
      <h3 className="font-semibold text-lg">{t.settings.colleagues}</h3>
      <p className="text-muted-foreground">{t.settings.colleaguesIntro}</p>
      {failure && (
        <p role="alert" className="text-destructive">
          {failure === "load" ? t.settings.colleaguesFailed : t.settings.colleagueActionFailed}
        </p>
      )}
      {lists && (
        <>
          <Card aria-label={t.settings.colleagues} role="region">
            {lists.colleagues.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t.settings.noColleagues}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {lists.colleagues.map((colleague) => (
                  <li key={colleague.id} className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2">
                        <Avatar name={colleague.name} size="sm" />
                        <span className="truncate">{colleague.name}</span>
                      </span>
                      <span className="flex gap-1">
                        <Button
                          variant="ghost"
                          aria-label={t.settings.versionsLabel(colleague.name)}
                          aria-expanded={showing === colleague.id}
                          onClick={() => setShowing(showing === colleague.id ? null : colleague.id)}
                        >
                          {t.settings.versions}
                        </Button>
                        {confirming !== colleague.id && (
                          <Button
                            variant="ghost"
                            aria-label={t.settings.deleteColleagueLabel(colleague.name)}
                            onClick={() => setConfirming(colleague.id)}
                          >
                            {t.settings.deleteColleague}
                          </Button>
                        )}
                      </span>
                    </div>
                    {showing === colleague.id && (
                      <ColleagueVersions api={api} moduleId={colleague.id} name={colleague.name} />
                    )}
                    {confirming === colleague.id && (
                      <div
                        role="alertdialog"
                        aria-label={t.settings.deleteColleagueLabel(colleague.name)}
                        className="flex flex-col gap-2 rounded-lg bg-muted p-3"
                      >
                        <p>{t.settings.confirmDelete(colleague.name)}</p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="primary"
                            onClick={() => void act(() => api.remove(colleague.id))}
                          >
                            {t.settings.confirmYes}
                          </Button>
                          <Button onClick={() => setConfirming(null)}>
                            {t.settings.confirmNo}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card aria-label={t.settings.trash} role="region">
            <CardTitle>{t.settings.trash}</CardTitle>
            {lists.trash.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t.settings.trashEmpty}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {lists.trash.map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{entry.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {t.settings.purgeOn(formatDate(entry.purgeAt))}
                      </span>
                    </span>
                    <Button
                      aria-label={t.settings.restoreLabel(entry.name)}
                      onClick={() => void act(() => api.restore(entry.id))}
                    >
                      {t.settings.restore}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}

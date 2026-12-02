import type { ModuleVersion } from "@kolega/shared";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/bg";
import type { ColleaguesApi } from "@/lib/settings-api";

const formatMoment = (iso: string) =>
  new Date(iso).toLocaleString("bg-BG", { dateStyle: "long", timeStyle: "short" });

/**
 * Версиите на един колега (#64): дата и кратко описание. Връщането на версия иска
 * потвърждение и сменя и спецификацията, и панела.
 */
export function ColleagueVersions({
  api,
  moduleId,
  name,
}: {
  api: ColleaguesApi;
  moduleId: string;
  name: string;
}) {
  const [versions, setVersions] = useState<ModuleVersion[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** Версията, чието връщане чака потвърждение. */
  const [confirming, setConfirming] = useState<number | null>(null);

  const reload = useCallback(() => api.versions(moduleId), [api, moduleId]);

  useEffect(() => {
    let current = true;
    reload().then(
      (loaded) => current && setVersions(loaded),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [reload]);

  async function restore(version: number) {
    setConfirming(null);
    setFailed(false);
    try {
      await api.restoreVersion(moduleId, version);
      setVersions(await reload());
    } catch {
      setFailed(true);
    }
  }

  return (
    <section
      aria-label={t.settings.versionsLabel(name)}
      className="flex flex-col gap-2 rounded-lg bg-muted p-3"
    >
      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t.settings.versionsFailed}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {versions?.map((version) => (
          <li key={version.version} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{version.summary ?? t.settings.firstVersion}</span>
                <span className="text-muted-foreground text-xs">
                  {formatMoment(version.createdAt)}
                </span>
              </span>
              {version.current ? (
                <span className="text-muted-foreground text-sm">{t.settings.currentVersion}</span>
              ) : (
                confirming !== version.version && (
                  <Button
                    variant="ghost"
                    aria-label={t.settings.restoreVersionLabel(version.version)}
                    onClick={() => setConfirming(version.version)}
                  >
                    {t.settings.restoreVersion}
                  </Button>
                )
              )}
            </div>
            {confirming === version.version && (
              <div
                role="alertdialog"
                aria-label={t.settings.restoreVersionLabel(version.version)}
                className="flex flex-col gap-2 rounded-lg bg-background p-3"
              >
                <p>{t.settings.confirmRestoreVersion}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => void restore(version.version)}>
                    {t.settings.restoreVersionYes}
                  </Button>
                  <Button onClick={() => setConfirming(null)}>{t.settings.confirmNo}</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

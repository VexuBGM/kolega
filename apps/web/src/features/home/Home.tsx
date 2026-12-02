import type { ModuleSummary } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { colleaguePath } from "@/features/colleagues/ColleagueList";
import { HealthStatus } from "@/features/health/HealthStatus";
import { Screen, SettingsLink } from "@/features/layout/Screen";
import { ThemeToggle } from "@/features/theme/ThemeToggle";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import { fetchModules } from "@/lib/modules-api";

/** Началният екран: карта за всеки колега и чат с KOLEGA там, където е чатът при колегите. */
export function Home(props: { api?: ChatApi; loadColleagues?: () => Promise<ModuleSummary[]> }) {
  const { loadColleagues = fetchModules } = props;
  const [modules, setModules] = useState<ModuleSummary[]>([]);

  useEffect(() => {
    let current = true;
    loadColleagues().then(
      (loaded) => current && setModules(loaded),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [loadColleagues]);

  return (
    <Screen api={props.api} loadColleagues={loadColleagues}>
      {({ openChat }) => (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2 lg:hidden">
            <span className="font-display font-semibold text-lg tracking-tight">
              {t.chat.kolegaName}
            </span>
            <div className="flex items-center gap-2">
              <SettingsLink />
              <ThemeToggle />
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex max-w-3xl flex-col gap-6 p-4 lg:p-8">
              <div>
                <h1 className="font-display font-semibold text-xl tracking-tight">
                  {t.home.greeting}
                </h1>
                <p className="mt-1 text-muted-foreground">{t.home.intro}</p>
              </div>
              <ul aria-label={t.colleagues.title} className="grid gap-3 md:grid-cols-2">
                {modules.map((module) => (
                  <li key={module.id}>
                    <a
                      href={colleaguePath(module.id)}
                      className="flex h-full flex-col gap-2 rounded-lg border bg-card p-4 hover:border-foreground"
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        <Avatar name={module.name} size="sm" />
                        {module.name}
                      </span>
                      <span className="text-muted-foreground text-sm">{module.description}</span>
                    </a>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    onClick={openChat}
                    className="flex h-full min-h-control w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-4 text-muted-foreground hover:border-foreground hover:text-foreground"
                  >
                    <span className="font-semibold">+ {t.home.newColleague}</span>
                    <span className="text-xs">{t.home.newColleagueHint}</span>
                  </button>
                </li>
              </ul>
              <div className="flex justify-center">
                <HealthStatus />
              </div>
            </div>
          </div>
        </>
      )}
    </Screen>
  );
}

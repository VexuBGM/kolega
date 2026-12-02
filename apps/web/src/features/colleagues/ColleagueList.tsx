import type { ModuleSummary } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { t } from "@/i18n/bg";
import { fetchModules } from "@/lib/modules-api";

const COLLEAGUE_PREFIX = "/kolegi/";

/** Адресът на екрана на един колега. */
export const colleaguePath = (moduleId: string) =>
  `${COLLEAGUE_PREFIX}${encodeURIComponent(moduleId)}`;

/** Кой колега е отворен според адреса. Няма такъв: `undefined`. */
export function colleagueIdFromPath(pathname: string): string | undefined {
  if (!pathname.startsWith(COLLEAGUE_PREFIX)) {
    return undefined;
  }
  const id = decodeURIComponent(pathname.slice(COLLEAGUE_PREFIX.length).replace(/\/+$/, ""));
  return id === "" || id.includes("/") ? undefined : id;
}

/** Лента с колегите. Всеки води към своя екран с панела. */
export function ColleagueList({ load = fetchModules }: { load?: () => Promise<ModuleSummary[]> }) {
  const [modules, setModules] = useState<ModuleSummary[]>([]);

  useEffect(() => {
    let current = true;
    load().then(
      (loaded) => current && setModules(loaded),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [load]);

  if (modules.length === 0) {
    return null;
  }
  return (
    <nav
      aria-label={t.colleagues.title}
      className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1"
    >
      {modules.map((module) => (
        <a
          key={module.id}
          href={colleaguePath(module.id)}
          title={module.description}
          className="flex h-control shrink-0 items-center gap-2 rounded-full px-3 font-semibold text-muted-foreground text-sm hover:bg-muted hover:text-foreground"
        >
          <Avatar name={module.name} size="sm" />
          {module.name}
        </a>
      ))}
    </nav>
  );
}

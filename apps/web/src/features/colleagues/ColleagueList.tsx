import type { ModuleSummary } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { t } from "@/i18n/bg";
import { fetchModules } from "@/lib/modules-api";

const COLLEAGUE_PREFIX = "/kolegi/";

/** Адресът на екрана на един колега. */
export const colleaguePath = (moduleId: string) =>
  `${COLLEAGUE_PREFIX}${encodeURIComponent(moduleId)}`;

/** Адресът на отделния чат на колегата (#67). */
export const colleagueChatPath = (moduleId: string) => `${colleaguePath(moduleId)}/chat`;

/** Кой колега е отворен според адреса. Няма такъв: `undefined`. */
export function colleagueIdFromPath(pathname: string): string | undefined {
  if (!pathname.startsWith(COLLEAGUE_PREFIX)) {
    return undefined;
  }
  const id = decodeURIComponent(pathname.slice(COLLEAGUE_PREFIX.length).replace(/\/+$/, ""));
  return id === "" || id.includes("/") ? undefined : id;
}

const item =
  "flex min-h-control items-center gap-2 rounded-lg px-2 text-muted-foreground text-sm hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground";

/**
 * Колегите в менюто. Всеки води към своя екран с панела, а под него е отделният му чат (#172).
 * `current` е отвореният колега, `currentChat` е колегата с отворен отделен чат.
 */
export function ColleagueList({
  load = fetchModules,
  current,
  currentChat,
}: {
  load?: () => Promise<ModuleSummary[]>;
  current?: string | undefined;
  currentChat?: string | undefined;
}) {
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
    <nav aria-label={t.colleagues.title} className="flex flex-col gap-1">
      <h2 className="px-2 pt-3 pb-1 font-semibold text-muted-foreground text-xs">
        {t.colleagues.title}
      </h2>
      <ul className="flex flex-col gap-1">
        {modules.map((module) => (
          <li key={module.id} className="flex flex-col gap-1">
            <a
              href={colleaguePath(module.id)}
              title={module.description}
              aria-current={module.id === current ? "page" : undefined}
              className={`${item} font-semibold`}
            >
              <Avatar name={module.name} size="sm" />
              <span className="truncate">{module.name}</span>
            </a>
            <a
              href={colleagueChatPath(module.id)}
              aria-current={module.id === currentChat ? "page" : undefined}
              className={`${item} pl-8`}
            >
              <span className="truncate">{t.colleagues.chatTitle(module.name)}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

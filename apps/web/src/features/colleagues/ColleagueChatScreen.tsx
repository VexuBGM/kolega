import type { ModuleDetails, ModuleSummary } from "@kolega/shared";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Chat } from "@/features/chat/Chat";
import { MenuShell } from "@/features/layout/Menu";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { t } from "@/i18n/bg";
import { type ChatApi, colleagueChatApi } from "@/lib/chat-api";
import { createDocumentsApi } from "@/lib/documents-api";
import { fetchModule } from "@/lib/modules-api";

export { colleagueChatPath } from "./ColleagueList";

/** Чий отделен чат е отворен според адреса. Няма такъв: `undefined`. */
export function colleagueChatIdFromPath(pathname: string): string | undefined {
  const match = /^\/kolegi\/([^/]+)\/chat\/?$/.exec(pathname);
  return match?.[1] === undefined ? undefined : decodeURIComponent(match[1]);
}

/**
 * Отделният чат на колегата: говориш само с него. Съобщенията са само тук,
 * а записите и паметта са общи с главния чат.
 */
export function ColleagueChatScreen(props: {
  moduleId: string;
  load?: (moduleId: string) => Promise<ModuleDetails | undefined>;
  api?: ChatApi;
  loadColleagues?: () => Promise<ModuleSummary[]>;
}) {
  const { moduleId, load = fetchModule } = props;
  const [name, setName] = useState<string | null>(null);
  const api = useMemo(() => props.api ?? colleagueChatApi(moduleId), [props.api, moduleId]);
  // Документ, прикачен тук, е на този колега, а съобщенията за него са в този чат.
  const documents = useMemo(() => createDocumentsApi(undefined, { chat: moduleId }), [moduleId]);

  useEffect(() => {
    let current = true;
    load(moduleId).then(
      (module) => current && setName(module?.name ?? null),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [moduleId, load]);

  const title = name ?? t.colleagues.title;
  return (
    <MenuShell currentChat={moduleId} load={props.loadColleagues}>
      {(menu) => (
        <main className="flex min-h-0 flex-1 flex-col">
          <OfflineBanner />
          <header className="flex items-center gap-3 border-b px-4 py-2">
            {menu.button}
            {name && <Avatar name={name} />}
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-semibold leading-tight">
                {t.colleagues.chatTitle(title)}
              </h1>
              <p className="truncate text-muted-foreground text-xs">
                {t.colleagues.chatIntro(title)}
              </p>
            </div>
          </header>
          <Chat api={api} title={t.colleagues.chatTitle(title)} documents={documents} />
        </main>
      )}
    </MenuShell>
  );
}

import type { ChatConversation, ModuleDetails, ModuleSummary } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { MenuShell } from "@/features/layout/Menu";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { t } from "@/i18n/bg";
import { conversationLabel, conversationWhen, withConversation } from "@/lib/conversations";
import { fetchModule } from "@/lib/modules-api";
import { colleagueChatPath } from "./ColleagueList";

/** Чий пълен списък с разговори е отворен според адреса (#210). `null` е главният чат. */
export function conversationsChatFromPath(pathname: string): string | null | undefined {
  if (/^\/razgovori\/?$/.test(pathname)) {
    return null;
  }
  const match = /^\/kolegi\/([^/]+)\/razgovori\/?$/.exec(pathname);
  return match?.[1] === undefined ? undefined : decodeURIComponent(match[1]);
}

/**
 * Пълният списък с разговорите на един чат (#210): заглавия и дати, от последно писания.
 * Всеки разговор се отваря в своя чат.
 */
export function ConversationsScreen(props: {
  /** Модулът на колега с отделен чат. `null` е главният чат с KOLEGA. */
  chat: string | null;
  load?: (moduleId: string) => Promise<ModuleDetails | undefined>;
  loadColleagues?: () => Promise<ModuleSummary[]>;
  loadConversations?: () => Promise<ChatConversation[]>;
}) {
  const { chat, load = fetchModule } = props;
  const [name, setName] = useState<string | null>(chat === null ? t.chat.kolegaName : null);

  useEffect(() => {
    if (chat === null) {
      return;
    }
    let live = true;
    load(chat).then(
      (module) => live && setName(module?.name ?? t.colleagues.title),
      () => live && setName(t.colleagues.title),
    );
    return () => {
      live = false;
    };
  }, [chat, load]);

  const chatPath = chat === null ? "/" : colleagueChatPath(chat);
  const title = t.conversations.listTitle(name ?? "…");

  return (
    <MenuShell settings load={props.loadColleagues} loadConversations={props.loadConversations}>
      {(menu) => {
        const failed = menu.conversations === "failed";
        const list = Array.isArray(menu.conversations)
          ? menu.conversations.filter((item) => item.chat === chat)
          : null;
        return (
          <main className="flex min-h-0 flex-1 flex-col">
            <OfflineBanner />
            <header className="flex items-center gap-3 border-b px-4 py-2">
              {menu.button}
              {name && <Avatar name={name} />}
              <h1 className="min-w-0 flex-1 truncate font-semibold leading-tight">{title}</h1>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto flex max-w-3xl flex-col p-3 lg:p-6">
                {list === null && (
                  <p role={failed ? "alert" : "status"} className="p-2 text-muted-foreground">
                    {failed ? t.conversations.loadFailed : t.conversations.loading}
                  </p>
                )}
                {list?.length === 0 && (
                  <p role="status" className="p-2 text-muted-foreground">
                    {t.conversations.empty}
                  </p>
                )}
                {list && list.length > 0 && (
                  <ul aria-label={title} className="flex flex-col gap-1">
                    {list.map((item) => (
                      <li key={item.id}>
                        <a
                          href={withConversation(chatPath, item.current ? null : item.id)}
                          aria-current={item.current ? "true" : undefined}
                          className="flex min-h-control items-center gap-3 rounded-lg px-3 py-2 hover:bg-muted aria-[current=true]:bg-muted focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
                        >
                          <span className="min-w-0 flex-1 truncate font-semibold text-sm">
                            {conversationLabel(item)}
                          </span>
                          {item.current ? (
                            <span className="shrink-0 rounded-full bg-primary-soft px-2 font-bold text-primary-text text-xs">
                              {t.conversations.current}
                            </span>
                          ) : (
                            <span className="shrink-0 text-muted-foreground text-xs">
                              {conversationWhen(
                                item.updatedAt,
                                new Date(),
                                t.conversations.yesterday,
                              )}
                            </span>
                          )}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </main>
        );
      }}
    </MenuShell>
  );
}

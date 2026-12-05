import type { ChatConversation, ModuleDetails, ModuleSummary } from "@kolega/shared";
import { useEffect, useMemo, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Chat } from "@/features/chat/Chat";
import { useNewChat } from "@/features/chat/NewChat";
import {
  conversationSubtitle,
  findOpen,
  OldConversationNote,
} from "@/features/chat/OldConversation";
import { MenuShell } from "@/features/layout/Menu";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { t } from "@/i18n/bg";
import { type ChatApi, colleagueChatApi } from "@/lib/chat-api";
import {
  announceConversations,
  CONVERSATION_PARAM,
  conversationFromLocation,
} from "@/lib/conversations";
import { createDocumentsApi } from "@/lib/documents-api";
import { fetchModule } from "@/lib/modules-api";

import { colleagueChatPath } from "./ColleagueList";

export { colleagueChatPath };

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
  loadConversations?: () => Promise<ChatConversation[]>;
}) {
  const { moduleId, load = fetchModule } = props;
  const [name, setName] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  // Стар разговор от менюто (#210). Без него е текущият.
  const [conversation, setConversation] = useState(() => conversationFromLocation());
  const api = useMemo(
    () => announceConversations(props.api ?? colleagueChatApi(moduleId, conversation)),
    [props.api, moduleId, conversation],
  );
  // Документ, прикачен тук, е на този колега, а съобщенията за него са в този чат и разговор.
  const documents = useMemo(
    () => createDocumentsApi(undefined, { chat: moduleId, conversation }),
    [moduleId, conversation],
  );
  // След „Нов разговор“ в стар разговор чатът е в новия, текущия.
  const newChat = useNewChat(api, () => {
    if (conversation !== null) {
      const params = new URLSearchParams(window.location.search);
      params.delete(CONVERSATION_PARAM);
      const rest = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
      setConversation(null);
    }
  });

  useEffect(() => {
    let current = true;
    load(moduleId).then(
      (module) => {
        if (current) {
          setName(module?.name ?? null);
          setMissing(!module);
        }
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [moduleId, load]);

  const title = name ?? t.colleagues.title;
  const heading = missing ? t.colleagues.missing : t.colleagues.chatTitle(title);
  return (
    <MenuShell
      currentChat={moduleId}
      conversation={{ chat: moduleId, id: conversation }}
      load={props.loadColleagues}
      loadConversations={props.loadConversations}
    >
      {(menu) => {
        const open = findOpen(menu.conversations, { chat: moduleId, id: conversation });
        return (
          <main className="flex min-h-0 flex-1 flex-col">
            <OfflineBanner />
            <header className="flex items-center gap-3 border-b px-4 py-2">
              {menu.button}
              {name && <Avatar name={name} />}
              <div className="min-w-0 flex-1">
                <h1 className="truncate font-semibold leading-tight">{heading}</h1>
                {!missing && (
                  <p className="truncate text-muted-foreground text-xs">
                    {conversationSubtitle(open, t.colleagues.chatIntro(title))}
                  </p>
                )}
              </div>
              {!missing && newChat.button}
            </header>
            {missing ? (
              <p role="status" className="p-4 text-muted-foreground">
                {t.colleagues.missingHint}
              </p>
            ) : (
              <>
                {newChat.failure}
                <OldConversationNote conversation={open} todayHref={colleagueChatPath(moduleId)} />
                <Chat
                  key={`${conversation}-${newChat.chatKey}`}
                  api={api}
                  title={heading}
                  documents={documents}
                  onBusyChange={newChat.onBusyChange}
                />
              </>
            )}
          </main>
        );
      }}
    </MenuShell>
  );
}

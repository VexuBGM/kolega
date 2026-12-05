import type { ChatColleague, ChatConversation, ChatMessage, ModuleSummary } from "@kolega/shared";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Avatar } from "@/components/ui/avatar";
import { Chat } from "@/features/chat/Chat";
import { useNewChat } from "@/features/chat/NewChat";
import {
  conversationSubtitle,
  findOpen,
  OldConversationNote,
} from "@/features/chat/OldConversation";
import { plainText } from "@/features/documents/MessageText";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { t } from "@/i18n/bg";
import { type ChatApi, colleagueChatApi, mainChatApi } from "@/lib/chat-api";
import {
  announceConversations,
  CONVERSATION_PARAM,
  conversationFromLocation,
  withConversation,
} from "@/lib/conversations";
import { createDocumentsApi, documentsApi } from "@/lib/documents-api";
import { fetchModules } from "@/lib/modules-api";
import { cn } from "@/lib/utils";
import { watchLast } from "./chat-links";
import { CHAT_WIDTH, clampChatWidth, readChatWidth, saveChatWidth } from "./chat-width";
import { isWide, type MenuControls, MenuShell } from "./Menu";

export { SETTINGS_PATH, SettingsLink } from "./Menu";

/** Адресът носи `?chat`, когато чатът трябва да е отворен веднага. */
export const OPEN_CHAT_PARAM = "chat";

function openedByLink(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (!params.has(OPEN_CHAT_PARAM)) {
    return false;
  }
  params.delete(OPEN_CHAT_PARAM);
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  return true;
}

/** Знак в историята: тази стъпка е „чатът е отворен“ (#199). */
const CHAT_STATE = "kolegaChat";

/** Чатът е лист само под `lg`. Където няма matchMedia, не пипаме историята. */
function isSheet(): boolean {
  return typeof window.matchMedia === "function" && !isWide();
}

function authorOf(message: ChatMessage): string {
  if (message.role === "user") {
    return t.layout.you;
  }
  return message.colleague?.name ?? t.chat.kolegaName;
}

/** Последното съобщение за лентата. Авторът стои отпред, ако не е този, чийто е екранът. */
function lastLine(last: ChatMessage | undefined, owner: string, loaded: boolean): string {
  if (!last) {
    return loaded ? t.chat.placeholder : t.chat.loading;
  }
  const author = authorOf(last);
  const text = plainText(last.text);
  return author === owner ? text : `${author}: ${text}`;
}

/**
 * Подредбата „Таблото отпред“: основното съдържание (панелът или картите) е в средата, а
 * чатът е закачен към него. На телефон чатът е лента долу, която се вдига като лист; на
 * лаптоп е вдясно и ширината му се влачи за границата. Менюто с колегите е вляво (#172).
 */
export function Screen(props: {
  /** Колегата на този екран. Без него екранът е началният и чатът е с KOLEGA. */
  colleague?: ChatColleague;
  api?: ChatApi;
  loadColleagues?: () => Promise<ModuleSummary[]>;
  loadConversations?: () => Promise<ChatConversation[]>;
  children: (actions: { openChat: () => void; menu: MenuControls }) => ReactNode;
}) {
  const { colleague, loadColleagues = fetchModules } = props;
  /**
   * Чий е чатът (#212): на екрана на колега е собственият му чат, а на началния екран е
   * главният чат с KOLEGA.
   */
  const chat = colleague?.id ?? null;
  // Стар разговор от менюто (#210): чатът се отваря веднага и е в него.
  const [conversation, setConversation] = useState(() => conversationFromLocation());
  const [open, setOpen] = useState(() => openedByLink() || conversation !== null);
  const api = useMemo(
    () =>
      announceConversations(
        props.api ??
          (chat === null ? mainChatApi(conversation) : colleagueChatApi(chat, conversation)),
      ),
    [props.api, chat, conversation],
  );
  // Документ, прикачен тук, е на колегата на екрана и остава в този разговор.
  const documents = useMemo(
    () =>
      chat === null && conversation === null
        ? documentsApi
        : createDocumentsApi(undefined, { ...(chat === null ? {} : { chat }), conversation }),
    [chat, conversation],
  );
  const [focusWanted, setFocusWanted] = useState(false);
  const [last, setLast] = useState<ChatMessage | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [width, setWidth] = useState(readChatWidth);
  const dock = useRef<HTMLElement>(null);
  const pushed = useRef(false);
  const drag = useRef<{ x: number; width: number } | null>(null);

  const current = colleague?.id;
  // Предаване в главния чат остава в него: отговорът на колегата е тук, при KOLEGA (#212).
  const linkedApi = useMemo(
    () =>
      watchLast(api, (message) => {
        setLast(message);
        setLoaded(true);
      }),
    [api],
  );

  // След „Нов разговор“ в стар разговор чатът е в новия, текущия.
  const newChat = useNewChat(linkedApi, () => {
    if (conversation !== null) {
      const params = new URLSearchParams(window.location.search);
      params.delete(CONVERSATION_PARAM);
      const rest = params.toString();
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${rest ? `?${rest}` : ""}`,
      );
      setConversation(null);
    }
  });

  // Отвореният лист е стъпка в историята: „Назад“ го затваря и остава на екрана (#199).
  const closeChat = useCallback(() => {
    if (pushed.current) {
      window.history.back();
    } else {
      setOpen(false);
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      const isOpen = window.history.state?.[CHAT_STATE] === true;
      pushed.current = isOpen;
      setOpen(isOpen);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent) => event.key === "Escape" && closeChat();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, closeChat]);

  useEffect(() => {
    if (open && focusWanted) {
      dock.current?.querySelector("textarea")?.focus();
      setFocusWanted(false);
    }
  }, [open, focusWanted]);

  function showChat() {
    if (!open && !pushed.current && isSheet()) {
      window.history.pushState({ ...window.history.state, [CHAT_STATE]: true }, "");
      pushed.current = true;
    }
    setOpen(true);
  }

  function openChat() {
    showChat();
    setFocusWanted(true);
  }

  function resize(next: number) {
    const clamped = clampChatWidth(next);
    setWidth(clamped);
    saveChatWidth(clamped);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, width };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current) {
      // Чатът е вдясно: границата наляво го разширява.
      setWidth(clampChatWidth(drag.current.width + drag.current.x - event.clientX));
    }
  }

  function endDrag() {
    if (drag.current) {
      drag.current = null;
      saveChatWidth(width);
    }
  }

  function onGripKey(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = {
      ArrowLeft: width + CHAT_WIDTH.step,
      ArrowRight: width - CHAT_WIDTH.step,
      Home: CHAT_WIDTH.min,
      End: CHAT_WIDTH.max,
    };
    const next = keys[event.key];
    if (next !== undefined) {
      event.preventDefault();
      resize(next);
    }
  }

  const name = colleague?.name ?? t.chat.kolegaName;

  return (
    <MenuShell
      current={current}
      conversation={{ chat, id: conversation }}
      load={loadColleagues}
      loadConversations={props.loadConversations}
    >
      {(menu) => {
        const shown = findOpen(menu.conversations, { chat, id: conversation });
        return (
          <>
            <OfflineBanner />
            <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
              <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
                {props.children({ openChat, menu })}
              </main>

              <button
                type="button"
                aria-label={t.layout.openChat}
                aria-expanded={open}
                onClick={showChat}
                className="m-3 flex shrink-0 items-center gap-3 rounded-lg border bg-card px-4 py-3 text-left shadow-sm lg:hidden"
              >
                <Avatar name={name} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-muted-foreground text-xs">{name}</span>
                  <span className="block truncate">{lastLine(last, name, loaded)}</span>
                </span>
                <span
                  aria-hidden="true"
                  className="shrink-0 font-semibold text-primary-text text-sm"
                >
                  {t.layout.chat} ↑
                </span>
              </button>

              {open && (
                // biome-ignore lint/a11y/noStaticElementInteractions: затварянето е и с бутон, и с Escape
                // biome-ignore lint/a11y/useKeyWithClickEvents: затварянето е и с бутон, и с Escape
                <div
                  data-testid="chat-scrim"
                  onClick={closeChat}
                  className="fixed inset-0 z-20 bg-foreground/40 lg:hidden"
                />
              )}

              <aside
                ref={dock}
                aria-label={t.chat.title}
                data-testid="chat-dock"
                data-open={open}
                style={{ "--chat-w": `${width}px` } as CSSProperties}
                className={cn(
                  "fixed inset-x-0 bottom-0 z-30 flex h-6/7 flex-col rounded-t-lg border-t bg-surface shadow-lg transition-transform",
                  "lg:visible lg:relative lg:inset-auto lg:z-auto lg:h-auto lg:w-(--chat-w) lg:shrink-0 lg:translate-y-0 lg:rounded-none lg:border-t-0 lg:border-l lg:shadow-none",
                  open ? "translate-y-0" : "invisible translate-y-full",
                )}
              >
                {/* biome-ignore lint/a11y/useSemanticElements: граница, която се влачи, не линия */}
                <div
                  role="separator"
                  aria-label={t.layout.resize}
                  aria-orientation="vertical"
                  aria-valuemin={CHAT_WIDTH.min}
                  aria-valuemax={CHAT_WIDTH.max}
                  aria-valuenow={width}
                  tabIndex={0}
                  data-testid="chat-resize"
                  onPointerDown={startDrag}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={onGripKey}
                  className="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none hover:bg-primary/50 focus-visible:bg-primary/50 focus-visible:outline-none lg:block"
                />
                <div className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
                  <Avatar name={name} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold leading-tight">{name}</p>
                    <p className="truncate text-muted-foreground text-xs">
                      {conversationSubtitle(shown, colleague ? t.layout.chat : t.layout.kolegaRole)}
                    </p>
                  </div>
                  {newChat.button}
                  <button
                    type="button"
                    aria-label={t.layout.closeChat}
                    onClick={closeChat}
                    className="grid size-control shrink-0 place-items-center rounded-full font-semibold text-lg hover:bg-muted lg:hidden"
                  >
                    ✕
                  </button>
                </div>
                {newChat.failure}
                <OldConversationNote
                  conversation={shown}
                  todayHref={withConversation(window.location.pathname, null)}
                />
                <Chat
                  key={`${conversation}-${newChat.chatKey}`}
                  api={linkedApi}
                  documents={documents}
                  onBusyChange={newChat.onBusyChange}
                />
              </aside>
            </div>
          </>
        );
      }}
    </MenuShell>
  );
}

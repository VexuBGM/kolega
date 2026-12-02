import type { ChatColleague, ChatMessage, ModuleSummary } from "@kolega/shared";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Avatar } from "@/components/ui/avatar";
import { Logo } from "@/components/ui/logo";
import { Chat } from "@/features/chat/Chat";
import { ColleagueList, colleaguePath } from "@/features/colleagues/ColleagueList";
import { plainText } from "@/features/documents/MessageText";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { ThemeToggle } from "@/features/theme/ThemeToggle";
import { t } from "@/i18n/bg";
import { type ChatApi, chatApi } from "@/lib/chat-api";
import { fetchModules } from "@/lib/modules-api";
import { cn } from "@/lib/utils";
import { followHandoff, watchLast } from "./chat-links";
import { CHAT_WIDTH, clampChatWidth, readChatWidth, saveChatWidth } from "./chat-width";

/** Адресът на настройките. */
export const SETTINGS_PATH = "/nastroiki";

/** Линкът към настройките: в горната лента на лаптоп и горе на началния екран на телефон. */
export function SettingsLink() {
  return (
    <a
      href={SETTINGS_PATH}
      className="rounded-lg px-2 font-semibold text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
    >
      {t.settings.link}
    </a>
  );
}

/** Адресът носи `?chat`, когато чатът трябва да е отворен веднага (след предаване). */
const OPEN_CHAT_PARAM = "chat";

/** Отива на екрана на колегата, на който е предаден разговорът, с отворен чат. */
function goToColleague(moduleId: string) {
  window.location.assign(`${colleaguePath(moduleId)}?${OPEN_CHAT_PARAM}`);
}

function openedFromHandoff(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (!params.has(OPEN_CHAT_PARAM)) {
    return false;
  }
  params.delete(OPEN_CHAT_PARAM);
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
  return true;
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

/** Лента горе на лаптоп: логото, KOLEGA и колегите. На телефон всеки екран има свой ред горе. */
function TopNav(props: { current?: string; load: () => Promise<ModuleSummary[]> }) {
  return (
    <header className="hidden items-center gap-6 border-b px-4 py-2 lg:flex">
      <Logo />
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <a
          href="/"
          aria-current={props.current === undefined ? "page" : undefined}
          className="flex h-control shrink-0 items-center gap-2 rounded-full px-3 font-semibold text-muted-foreground text-sm hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
        >
          <Avatar name={t.chat.kolegaName} size="sm" />
          {t.chat.kolegaName}
        </a>
        <ColleagueList current={props.current} load={props.load} />
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <SettingsLink />
        <ThemeToggle />
      </div>
    </header>
  );
}

/**
 * Подредбата „Таблото отпред“: основното съдържание (панелът или картите) е в средата, а
 * чатът е закачен към него. На телефон чатът е лента долу, която се вдига като лист; на
 * лаптоп е вдясно и ширината му се влачи за границата.
 */
export function Screen(props: {
  /** Колегата на този екран. Без него екранът е началният и чатът е с KOLEGA. */
  colleague?: ChatColleague;
  api?: ChatApi;
  loadColleagues?: () => Promise<ModuleSummary[]>;
  /** Отваря екрана на колега след предаване. */
  go?: (moduleId: string) => void;
  children: (actions: { openChat: () => void }) => ReactNode;
}) {
  const { colleague, api = chatApi, loadColleagues = fetchModules, go = goToColleague } = props;
  const [open, setOpen] = useState(openedFromHandoff);
  const [focusWanted, setFocusWanted] = useState(false);
  const [last, setLast] = useState<ChatMessage | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [width, setWidth] = useState(readChatWidth);
  const dock = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);

  const current = colleague?.id;
  const linkedApi = useMemo(
    () =>
      followHandoff(
        watchLast(api, (message) => {
          setLast(message);
          setLoaded(true);
        }),
        current,
        go,
      ),
    [api, current, go],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (open && focusWanted) {
      dock.current?.querySelector("textarea")?.focus();
      setFocusWanted(false);
    }
  }, [open, focusWanted]);

  function openChat() {
    setOpen(true);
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
    <div className="flex h-dvh flex-col">
      <TopNav current={current} load={loadColleagues} />
      <OfflineBanner />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          {props.children({ openChat })}
        </main>

        <button
          type="button"
          aria-label={t.layout.openChat}
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="m-3 flex shrink-0 items-center gap-3 rounded-lg border bg-card px-4 py-3 text-left shadow-sm lg:hidden"
        >
          <Avatar name={name} />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-muted-foreground text-xs">{name}</span>
            <span className="block truncate">{lastLine(last, name, loaded)}</span>
          </span>
          <span aria-hidden="true" className="shrink-0 font-semibold text-primary-text text-sm">
            {t.layout.chat} ↑
          </span>
        </button>

        {open && (
          // biome-ignore lint/a11y/noStaticElementInteractions: затварянето е и с бутон, и с Escape
          // biome-ignore lint/a11y/useKeyWithClickEvents: затварянето е и с бутон, и с Escape
          <div
            data-testid="chat-scrim"
            onClick={() => setOpen(false)}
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
                {colleague ? t.layout.chat : t.layout.kolegaRole}
              </p>
            </div>
            <button
              type="button"
              aria-label={t.layout.closeChat}
              onClick={() => setOpen(false)}
              className="grid size-control shrink-0 place-items-center rounded-full font-semibold text-lg hover:bg-muted lg:hidden"
            >
              ✕
            </button>
          </div>
          <Chat api={linkedApi} />
        </aside>
      </div>
    </div>
  );
}

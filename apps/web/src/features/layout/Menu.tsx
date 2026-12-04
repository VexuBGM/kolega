import type { ChatConversation, ModuleSummary } from "@kolega/shared";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Logo } from "@/components/ui/logo";
import {
  ChatGroup,
  ColleagueList,
  KOLEGA_KEY,
  type OpenConversation,
  useExpanded,
} from "@/features/colleagues/ColleagueList";
import { ThemeToggle } from "@/features/theme/ThemeToggle";
import { t } from "@/i18n/bg";
import { fetchConversations, useConversations } from "@/lib/conversations";
import { fetchModules } from "@/lib/modules-api";
import { cn } from "@/lib/utils";

/**
 * Къде се помни дали менюто на лаптоп е отворено. Започва затворено, за да има панелът
 * цялата ширина и подредбата му от #55 да се запази.
 */
const OPEN_KEY = "kolega.menu.open";
/** Ширината, от която менюто е до съдържанието, а не върху него (`lg` в Tailwind). */
const WIDE_FROM = 1024;
/** Ширината на менюто на лаптоп и като чекмедже на телефон (#210). */
const MENU_WIDTH = { wide: 272, drawer: 300 } as const;

/** Адресът на настройките. */
export const SETTINGS_PATH = "/nastroiki";

/** Линкът към настройките: долу в менюто. */
export function SettingsLink(props: { current?: boolean }) {
  return (
    <a
      href={SETTINGS_PATH}
      aria-current={props.current ? "page" : undefined}
      className="rounded-lg px-2 font-semibold text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
    >
      {t.settings.link}
    </a>
  );
}

export function isWide(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia(`(min-width: ${WIDE_FROM}px)`).matches
  );
}

function readClosed(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "1";
  } catch {
    return true;
  }
}

function saveClosed(closed: boolean) {
  try {
    if (closed) {
      localStorage.removeItem(OPEN_KEY);
    } else {
      localStorage.setItem(OPEN_KEY, "1");
    }
  } catch {
    // Без памет менюто просто започва затворено.
  }
}

/** Иконката на менюто: страница с колона вляво, като в Claude. */
function MenuIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="size-6 fill-none stroke-current"
      strokeWidth="1.5"
    >
      <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
      <path d="M7.75 3.75v12.5" />
    </svg>
  );
}

const iconButton =
  "grid size-control shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2";

/** Какво получава съдържанието до менюто. */
export type MenuControls = {
  /** Бутонът, който отваря менюто. Сам се крие, докато менюто е отворено до съдържанието. */
  button: ReactNode;
  /** Менюто е отворено до съдържанието (на лаптоп). */
  docked: boolean;
  /** Разговорите във всички чатове (#210). Докато не са дошли: `null`; при грешка: `"failed"`. */
  conversations: ChatConversation[] | null | "failed";
};

/**
 * Менюто вляво, като в Claude: KOLEGA, колегите и отделният чат на всеки (#172). Под всеки
 * се разгъват последните му разговори (#210). На лаптоп е до съдържанието, започва затворено
 * и помни избора. На телефон излиза отляво върху екрана като чекмедже.
 */
export function MenuShell(props: {
  /** Отвореният колега. Без него е началният екран. */
  current?: string;
  /** Чий отделен чат е отворен. */
  currentChat?: string;
  /** Отвореният разговор: отбелязан е в менюто. */
  conversation?: OpenConversation;
  /** Отворени са настройките или списък: нито един ред в менюто не е текущ. */
  settings?: boolean;
  load?: () => Promise<ModuleSummary[]>;
  loadConversations?: () => Promise<ChatConversation[]>;
  children: (menu: MenuControls) => ReactNode;
}) {
  const { load = fetchModules, loadConversations = fetchConversations } = props;
  const loaded = useConversations(loadConversations);
  const conversations = Array.isArray(loaded) ? loaded : [];
  const expanded = useExpanded();
  const [closed, setClosed] = useState(readClosed);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    if (!sheet) {
      return;
    }
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setSheet(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheet]);

  function open() {
    if (isWide()) {
      setClosed(false);
      saveClosed(false);
    } else {
      setSheet(true);
    }
  }

  function close() {
    if (isWide()) {
      setClosed(true);
      saveClosed(true);
    } else {
      setSheet(false);
    }
  }

  const button = (
    <button
      type="button"
      aria-label={t.layout.openMenu}
      aria-expanded={sheet}
      onClick={open}
      className={cn(iconButton, !closed && "lg:hidden")}
    >
      <MenuIcon />
    </button>
  );

  const home = props.current === undefined && props.currentChat === undefined && !props.settings;

  return (
    <div className="flex h-dvh">
      {sheet && (
        // biome-ignore lint/a11y/noStaticElementInteractions: затварянето е и с бутон, и с Escape
        // biome-ignore lint/a11y/useKeyWithClickEvents: затварянето е и с бутон, и с Escape
        <div
          data-testid="menu-scrim"
          onClick={() => setSheet(false)}
          className="fixed inset-0 z-40 bg-foreground/40 lg:hidden"
        />
      )}
      <aside
        aria-label={t.layout.menu}
        data-testid="menu"
        data-open={sheet}
        style={
          {
            "--menu-w": `${MENU_WIDTH.wide}px`,
            "--drawer-w": `${MENU_WIDTH.drawer}px`,
          } as CSSProperties
        }
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-(--drawer-w) max-w-full flex-col gap-2 border-r bg-surface p-3 shadow-lg transition-transform lg:w-(--menu-w)",
          "lg:relative lg:z-auto lg:shrink-0 lg:translate-x-0 lg:shadow-none",
          sheet ? "translate-x-0" : "invisible -translate-x-full lg:visible",
          closed ? "lg:hidden" : "lg:flex",
        )}
      >
        <div className="flex items-center justify-between gap-2 pl-2">
          <Logo />
          <button
            type="button"
            aria-label={t.layout.closeMenu}
            onClick={close}
            className={iconButton}
          >
            <MenuIcon />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          <ul className="flex flex-col">
            <ChatGroup
              name={t.chat.kolegaName}
              href="/"
              current={home}
              chat={null}
              chatPath="/"
              conversations={conversations.filter((item) => item.chat === null)}
              failed={loaded === "failed"}
              open={props.conversation}
              expanded={expanded.isOpen(KOLEGA_KEY)}
              onToggle={() => expanded.toggle(KOLEGA_KEY)}
            />
          </ul>
          <ColleagueList
            load={load}
            current={props.current}
            conversations={conversations}
            open={props.conversation}
            expanded={expanded}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <SettingsLink current={props.settings} />
          <ThemeToggle />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {props.children({ button, docked: !closed, conversations: loaded })}
      </div>
    </div>
  );
}

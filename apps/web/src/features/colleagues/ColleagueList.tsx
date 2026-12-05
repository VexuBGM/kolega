import type { ChatConversation, ModuleSummary } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { t } from "@/i18n/bg";
import { conversationLabel, withConversation } from "@/lib/conversations";
import { fetchModules } from "@/lib/modules-api";
import { cn } from "@/lib/utils";

const COLLEAGUE_PREFIX = "/kolegi/";

/** Адресът на екрана на един колега. */
export const colleaguePath = (moduleId: string) =>
  `${COLLEAGUE_PREFIX}${encodeURIComponent(moduleId)}`;

/** Адресът на отделния чат на колегата на цял екран (#67). */
export const colleagueChatPath = (moduleId: string) => `${colleaguePath(moduleId)}/chat`;

/**
 * Къде се отварят разговорите на чат (#212): на колега е екранът му, защото чатът там е
 * неговият; на KOLEGA е началният екран.
 */
export const conversationHome = (chat: string | null) =>
  chat === null ? "/" : colleaguePath(chat);

/** Адресът на пълния списък с разговори на чат (#210). `null` е главният чат с KOLEGA. */
export const conversationsPath = (chat: string | null) =>
  chat === null ? "/razgovori" : `${colleaguePath(chat)}/razgovori`;

/** Кой колега е отворен според адреса. Няма такъв: `undefined`. */
export function colleagueIdFromPath(pathname: string): string | undefined {
  if (!pathname.startsWith(COLLEAGUE_PREFIX)) {
    return undefined;
  }
  const id = decodeURIComponent(pathname.slice(COLLEAGUE_PREFIX.length).replace(/\/+$/, ""));
  return id === "" || id.includes("/") ? undefined : id;
}

/** Отвореният разговор: в кой чат е и кой е. `id: null` е текущият разговор на чата. */
export type OpenConversation = { chat: string | null; id: number | null };

/** Колко от последните разговори се виждат под KOLEGA и под колега (като в прототипа). */
const SHOWN = { kolega: 3, colleague: 4 } as const;

/** Ключът на KOLEGA в паметта за разгънатите чатове. */
const KOLEGA_KEY = "";
/** Къде се помни кои чатове в менюто са разгънати. */
const EXPANDED_KEY = "kolega.menu.expanded";

function readExpanded(): Set<string> {
  try {
    const saved = localStorage.getItem(EXPANDED_KEY);
    // Без запазен избор е разгънат само KOLEGA.
    return new Set(saved === null ? [KOLEGA_KEY] : (JSON.parse(saved) as string[]));
  } catch {
    return new Set([KOLEGA_KEY]);
  }
}

function saveExpanded(expanded: Set<string>) {
  try {
    localStorage.setItem(EXPANDED_KEY, JSON.stringify([...expanded]));
  } catch {
    // Без памет изборът важи до презареждането.
  }
}

/** Кои чатове са разгънати. Изборът се помни. */
export function useExpanded() {
  const [expanded, setExpanded] = useState(readExpanded);
  function toggle(key: string) {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) {
        next.add(key);
      }
      saveExpanded(next);
      return next;
    });
  }
  return { isOpen: (key: string) => expanded.has(key), toggle };
}

const row =
  "flex min-h-control min-w-0 flex-1 items-center gap-2 rounded-lg px-2 font-semibold text-muted-foreground text-sm hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground";
/** Ред под чата: текстът започва точно под името (аватарът и разстоянието до името). */
const sub =
  "flex min-h-8 items-center rounded-lg py-1 pr-2 pl-8 text-muted-foreground text-sm hover:bg-muted hover:text-foreground aria-[current=true]:bg-muted aria-[current=true]:font-semibold aria-[current=true]:text-foreground";
/** Текстът в реда: отстъпът довършва подравняването с името. */
const subText = "block min-w-0 truncate pl-2";

function Chevron(props: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4 fill-none stroke-current"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={props.open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

/**
 * Един чат в менюто (#210): ред с името и стрелка, а под него последните разговори,
 * отвореният отбелязан, и „Всички (N)“ към пълния списък.
 */
export function ChatGroup(props: {
  name: string;
  /** Накъде води самото име. */
  href: string;
  /** Името води към отворения екран. */
  current: boolean;
  /** Модулът на колега с отделен чат. `null` е главният чат. */
  chat: string | null;
  /** Адресът на чата: там се отварят разговорите му. */
  chatPath: string;
  /** Разговорите на този чат, от последно писания. */
  conversations: ChatConversation[];
  open?: OpenConversation | undefined;
  expanded: boolean;
  onToggle: () => void;
  /** Описанието на колегата при посочване. */
  description?: string;
  /** Разговорите не можаха да се заредят: не казваме, че ги няма. */
  failed?: boolean;
}) {
  const shown = props.conversations.slice(0, props.chat === null ? SHOWN.kolega : SHOWN.colleague);
  const isOpen = (item: ChatConversation) =>
    props.open !== undefined &&
    props.open.chat === props.chat &&
    (props.open.id === item.id || (props.open.id === null && item.current));
  const total = props.conversations.length;
  const listId = `menu-chat-${props.chat ?? "kolega"}`;
  return (
    <li className="flex flex-col">
      <div className="flex items-center">
        <a
          href={props.href}
          title={props.description}
          aria-current={props.current ? "page" : undefined}
          className={row}
        >
          <Avatar name={props.name} size="sm" />
          <span className="truncate">{props.name}</span>
        </a>
        <button
          type="button"
          aria-label={t.conversations.toggle(props.name)}
          aria-expanded={props.expanded}
          aria-controls={listId}
          onClick={props.onToggle}
          className="grid size-control shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
        >
          <Chevron open={props.expanded} />
        </button>
      </div>
      {props.expanded && (
        <ul id={listId} aria-label={t.conversations.toggle(props.name)} className="flex flex-col">
          {shown.map((item) => (
            <li key={item.id}>
              <a
                href={withConversation(props.chatPath, item.current ? null : item.id)}
                aria-current={isOpen(item) ? "true" : undefined}
                title={conversationLabel(item)}
                className={sub}
              >
                <span className={subText}>{conversationLabel(item)}</span>
              </a>
            </li>
          ))}
          {total === 0 && props.chat !== null && (
            // Колега без разговори: пътят към чата му е тук, на екрана му с отворен чат.
            <li>
              <a href={`${props.chatPath}?chat`} className={sub}>
                <span className={subText}>{t.colleagues.chatTitle(props.name)}</span>
              </a>
            </li>
          )}
          {total === 0 && props.chat === null && (
            <li className={cn(sub, "hover:bg-transparent hover:text-muted-foreground")}>
              <span className={subText}>
                {props.failed ? t.conversations.loadFailed : t.conversations.empty}
              </span>
            </li>
          )}
          {total > 0 && (
            <li>
              <a
                href={conversationsPath(props.chat)}
                className={cn(sub, "font-semibold text-primary-text hover:text-primary-text")}
              >
                <span className={subText}>{t.conversations.all(total)}</span>
              </a>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

/**
 * Колегите в менюто (#172). Всеки води към своя екран с панела, а под него се разгъват
 * разговорите от отделния му чат (#210). `current` е отвореният колега.
 */
export function ColleagueList({
  load = fetchModules,
  current,
  conversations = [],
  open,
  expanded,
}: {
  load?: () => Promise<ModuleSummary[]>;
  current?: string | undefined;
  conversations?: ChatConversation[];
  open?: OpenConversation | undefined;
  expanded?: ReturnType<typeof useExpanded>;
}) {
  const [modules, setModules] = useState<ModuleSummary[]>([]);
  const own = useExpanded();
  const state = expanded ?? own;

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
          <ChatGroup
            key={module.id}
            name={module.name}
            href={colleaguePath(module.id)}
            description={module.description}
            current={module.id === current}
            chat={module.id}
            chatPath={conversationHome(module.id)}
            conversations={conversations.filter((item) => item.chat === module.id)}
            open={open}
            expanded={state.isOpen(module.id)}
            onToggle={() => state.toggle(module.id)}
          />
        ))}
      </ul>
    </nav>
  );
}

export { KOLEGA_KEY };

import type { ChatConversation } from "@kolega/shared";
import type { OpenConversation } from "@/features/colleagues/ColleagueList";
import { t } from "@/i18n/bg";
import { conversationDate, conversationLabel } from "@/lib/conversations";

/** Иконата часовник пред реда за стар разговор. */
function ClockIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4 shrink-0 fill-none stroke-current"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** Отвореният разговор от списъка. Списъкът още не е дошъл или го няма в него: `undefined`. */
export function findOpen(
  conversations: ChatConversation[] | null | "failed",
  open: OpenConversation,
): ChatConversation | undefined {
  if (!Array.isArray(conversations)) {
    return undefined;
  }
  return conversations.find((item) =>
    open.id === null ? item.chat === open.chat && item.current : item.id === open.id,
  );
}

/** Подзаглавието на чата: заглавието на разговора, а без него `fallback`. */
export function conversationSubtitle(found: ChatConversation | undefined, fallback: string) {
  const label = found ? conversationLabel(found) : "";
  return label === "" ? fallback : label;
}

/**
 * Редът над съобщенията в стар разговор (#210): от кога е и връзка „Към днешния“ към
 * последния разговор на чата. В текущия разговор го няма.
 */
export function OldConversationNote(props: {
  conversation: ChatConversation | undefined;
  /** Адресът на чата с текущия разговор. */
  todayHref: string;
}) {
  const { conversation } = props;
  if (!conversation || conversation.current) {
    return null;
  }
  return (
    <div
      role="note"
      data-testid="old-conversation"
      className="flex shrink-0 items-center gap-2 bg-muted px-4 py-2 text-muted-foreground text-sm"
    >
      <ClockIcon />
      <span className="min-w-0 truncate">
        {t.conversations.from(conversationDate(conversation.createdAt))}
      </span>
      <a
        href={props.todayHref}
        className="ml-auto shrink-0 whitespace-nowrap rounded-lg font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
      >
        {t.conversations.toToday}
      </a>
    </div>
  );
}

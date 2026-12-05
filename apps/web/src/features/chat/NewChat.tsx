import { useState } from "react";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";

/** Иконката „нов разговор“: лист с молив, като в Claude. */
function NewChatIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="size-6 shrink-0 fill-none stroke-current"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M9 3.75H5.25a1.5 1.5 0 0 0-1.5 1.5v9.5a1.5 1.5 0 0 0 1.5 1.5h9.5a1.5 1.5 0 0 0 1.5-1.5V11" />
      <path d="m14.25 3.25 2.5 2.5-6.5 6.5H7.75v-2.5z" />
    </svg>
  );
}

/**
 * „Нов разговор“ (#180) за един чат. Бутонът стои в заглавието на чата, а самият чат
 * се зарежда наново с `chatKey`. Докато чатът чака отговор, бутонът не работи.
 */
export function useNewChat(api: ChatApi, onStarted?: () => void) {
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function start() {
    setStarting(true);
    setFailed(false);
    try {
      await api.startNew();
      onStarted?.();
      setRound((value) => value + 1);
    } catch {
      setFailed(true);
    } finally {
      setStarting(false);
    }
  }

  const button = (
    <button
      type="button"
      onClick={() => void start()}
      disabled={busy || starting}
      aria-label={t.chat.newChat}
      title={t.chat.newChat}
      className="flex min-h-control min-w-control shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 font-semibold text-muted-foreground text-sm hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <NewChatIcon />
      {/* На телефон е само иконата: заглавието на чата има нужда от мястото. */}
      <span aria-hidden="true" className="hidden sm:inline">
        {t.chat.newChat}
      </span>
    </button>
  );

  const failure = failed ? (
    <p role="alert" className="border-b px-4 py-2 text-destructive text-sm">
      {t.chat.newChatFailed}
    </p>
  ) : null;

  return { button, failure, chatKey: round, onBusyChange: setBusy };
}

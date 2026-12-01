import type { ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { t } from "@/i18n/bg";
import { type ChatApi, chatApi } from "@/lib/chat-api";
import { cn } from "@/lib/utils";

function Message(props: { from: ChatMessage["role"]; text: string; streaming?: boolean }) {
  const fromUser = props.from === "user";
  return (
    <li
      data-testid="chat-message"
      data-role={props.from}
      data-streaming={props.streaming ? "true" : undefined}
      className={cn("flex max-w-[85%] flex-col gap-1", fromUser ? "self-end" : "self-start")}
    >
      {!fromUser && (
        <span className="font-semibold text-muted-foreground text-xs">{t.chat.kolegaName}</span>
      )}
      <p
        data-testid="chat-message-text"
        className={cn(
          "whitespace-pre-wrap break-words rounded-xl px-4 py-2",
          fromUser ? "bg-foreground text-background" : "border bg-card text-card-foreground",
        )}
      >
        {props.text}
      </p>
    </li>
  );
}

/** Чатът с KOLEGA: записаният разговор, отговор на части и нов опит при грешка. */
export function Chat({ api = chatApi }: { api?: ChatApi }) {
  /** Записаните съобщения. `null` значи, че разговорът още се зарежда. */
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  /** Пратено съобщение, което сървърът още не е потвърдил, че е записал. */
  const [sending, setSending] = useState<string | null>(null);
  /** Отговорът, докато се пише. Става записано съобщение чак когато е цял. */
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<"load" | "send" | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    api.load().then(
      (loaded) => current && setMessages(loaded),
      () => current && setFailure("load"),
    );
    return () => {
      current = false;
    };
  }, [api]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: превърта при всяка промяна на разговора
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages, sending, streaming, busy, failure]);

  // Краят остава на екрана и когато мястото за разговора се смали (клавиатура на телефон).
  useEffect(() => {
    const list = scroller.current;
    if (!list || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => end.current?.scrollIntoView({ block: "end" }));
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  /** Води един отговор от сървъра. Връща дали съобщението на потребителя е на сигурно място. */
  async function follow(start: (onEvent: (event: ChatStreamEvent) => void) => Promise<void>) {
    let saved = false;
    setBusy(true);
    setFailure(null);
    try {
      await start((event) => {
        if (event.type === "user-message") {
          saved = true;
          setSending(null);
          setMessages((list) => [...(list ?? []), event.message]);
        } else if (event.type === "text-delta") {
          setStreaming((text) => text + event.text);
        } else if (event.type === "done") {
          setStreaming("");
          setMessages((list) => [...(list ?? []), event.message]);
        } else {
          setStreaming("");
        }
      });
      return true;
    } catch {
      // Прекъсната връзка. Ако съобщението е записано, остава в разговора за нов опит.
      return saved;
    } finally {
      setStreaming("");
      setBusy(false);
    }
  }

  async function send() {
    const text = draft.trim();
    if (text === "" || busy || messages === null) {
      return;
    }
    setDraft("");
    setSending(text);
    const reached = await follow((onEvent) => api.send(text, onEvent));
    if (!reached) {
      // Не е стигнало до сървъра: връща се в полето, за да не се губи.
      setSending(null);
      setDraft((current) => current || text);
      setFailure("send");
    }
  }

  function retry() {
    if (!busy) {
      void follow((onEvent) => api.retry(onEvent));
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  // Последното съобщение е на потребителя и никой не му отговаря: моделът не е успял.
  const unanswered = !busy && sending === null && messages?.at(-1)?.role === "user";

  return (
    <section
      aria-label={t.chat.title}
      className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col"
    >
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {messages === null && failure !== "load" && (
          <p role="status" className="text-muted-foreground">
            {t.chat.loading}
          </p>
        )}
        <ul className="flex flex-col gap-4">
          {messages?.map((message) => (
            <Message key={message.id} from={message.role} text={message.text} />
          ))}
          {sending !== null && <Message from="user" text={sending} />}
          {streaming !== "" && <Message from="assistant" text={streaming} streaming />}
        </ul>
        {busy && (
          <p role="status" className="mt-4 text-muted-foreground text-sm">
            {t.chat.writing}
          </p>
        )}
        {failure === "load" && (
          <p role="alert" className="text-destructive">
            {t.chat.loadFailed}
          </p>
        )}
        {failure === "send" && (
          <p role="alert" className="mt-4 text-destructive">
            {t.chat.sendFailed}
          </p>
        )}
        {unanswered && (
          <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 text-destructive">
            <span>{t.chat.replyFailed}</span>
            <button
              type="button"
              onClick={retry}
              className="rounded-lg border bg-card px-3 py-1 font-semibold text-card-foreground"
            >
              {t.chat.retry}
            </button>
          </div>
        )}
        <div ref={end} />
      </div>

      <form onSubmit={onSubmit} className="flex items-end gap-2 border-t px-4 py-3">
        <textarea
          aria-label={t.chat.inputLabel}
          placeholder={t.chat.placeholder}
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 resize-none rounded-xl border bg-card px-4 py-2 text-card-foreground"
        />
        <button
          type="submit"
          disabled={busy || messages === null}
          className="rounded-xl bg-foreground px-4 py-2 font-semibold text-background disabled:opacity-50"
        >
          {t.chat.send}
        </button>
      </form>
    </section>
  );
}

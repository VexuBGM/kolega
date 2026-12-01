import type { ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { useEffect, useRef, useState } from "react";
import { ChatMessage as ChatBubble } from "@/components/chat/ChatMessage";
import { Composer } from "@/components/chat/Composer";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/bg";
import { type ChatApi, chatApi } from "@/lib/chat-api";

function Message(props: { from: ChatMessage["role"]; text: string; streaming?: boolean }) {
  return (
    <li className="flex flex-col">
      <ChatBubble
        author={props.from === "user" ? undefined : t.chat.kolegaName}
        data-role={props.from}
        data-streaming={props.streaming ? "true" : undefined}
      >
        {props.text}
      </ChatBubble>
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
  const [failure, setFailure] = useState<"load" | "send" | "tools" | null>(null);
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
          if (event.reason === "tool-calls") {
            setFailure("tools");
          }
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

  async function send(text: string) {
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
            <span>{failure === "tools" ? t.chat.toolsFailed : t.chat.replyFailed}</span>
            <Button onClick={retry}>{t.chat.retry}</Button>
          </div>
        )}
        <div ref={end} />
      </div>

      <div className="border-t px-4 py-3">
        <Composer
          multiline
          label={t.chat.inputLabel}
          placeholder={t.chat.placeholder}
          value={draft}
          onValueChange={setDraft}
          onSend={(text) => void send(text)}
          sendDisabled={busy || messages === null}
        />
      </div>
    </section>
  );
}

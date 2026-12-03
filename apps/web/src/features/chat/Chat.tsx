import type { ChatAsk, ChatColleague, ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { useEffect, useRef, useState } from "react";
import { AskedLines } from "@/components/chat/AskedLines";
import { ChatMessage as ChatBubble } from "@/components/chat/ChatMessage";
import { Composer } from "@/components/chat/Composer";
import { Button } from "@/components/ui/button";
import { MessageText } from "@/features/documents/MessageText";
import { useDocuments } from "@/features/documents/useDocuments";
import { PanelPreview } from "@/features/panel/PanelPreview";
import { t } from "@/i18n/bg";
import { type ChatApi, chatApi } from "@/lib/chat-api";
import { type DocumentsApi, documentsApi } from "@/lib/documents-api";
import { ChatProposals } from "./ChatProposals";

function Message(props: {
  from: ChatMessage["role"];
  text: string;
  /** Колегата, написал отговора. Без него отговорът е на KOLEGA. */
  colleague?: ChatColleague | null | undefined;
  streaming?: boolean;
  /** Кои колеги са питани за този отговор. */
  asks?: ChatAsk[] | undefined;
  /** Прегледът на панела от строенето под съобщението (#63). */
  preview?: { buildId: number; key: string } | undefined;
  proposals?: ChatMessage["proposals"];
}) {
  const author = props.from === "user" ? undefined : (props.colleague?.name ?? t.chat.kolegaName);
  return (
    <li className="flex flex-col">
      <AskedLines asks={props.asks ?? []} />
      <ChatBubble
        author={author}
        data-role={props.from}
        data-author={author}
        data-streaming={props.streaming ? "true" : undefined}
      >
        <MessageText text={props.text} />
      </ChatBubble>
      {props.preview && (
        <PanelPreview buildId={props.preview.buildId} panelKey={props.preview.key} />
      )}
      <ChatProposals proposals={props.proposals ?? []} />
    </li>
  );
}

/** Съобщение, което още се пише: от кого е и какво е дошло дотук. */
type Live = { colleague: ChatColleague | null; text: string };

/** Чатът с KOLEGA и колегите: записаният разговор, отговор на части и нов опит при грешка. */
export function Chat({
  api = chatApi,
  title = t.chat.title,
  documents = documentsApi,
  onBusyChange,
}: {
  api?: ChatApi;
  title?: string;
  documents?: DocumentsApi;
  /** Казва кога чатът чака отговор: тогава не може да се започне нов разговор (#180). */
  onBusyChange?: (busy: boolean) => void;
}) {
  /** Записаните съобщения. `null` значи, че разговорът още се зарежда. */
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [draft, setDraft] = useState("");
  /** Пратено съобщение, което сървърът още не е потвърдил, че е записал. */
  const [sending, setSending] = useState<string | null>(null);
  /**
   * Отговорът, докато се пише: по едно съобщение за всеки, който е писал в този ход
   * (KOLEGA преди предаване, после колегата). Стават записани съобщения чак накрая.
   */
  const [live, setLive] = useState<Live[]>([]);
  /** Кои колеги са питани в отговора, който още се пише. */
  const [asking, setAsking] = useState<ChatAsk[]>([]);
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

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: превърта при всяка промяна на разговора
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages, sending, live, busy, failure]);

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
        } else if (event.type === "writer") {
          setLive((list) => [...list, { colleague: event.colleague, text: "" }]);
        } else if (event.type === "text-delta") {
          setLive((list) => {
            const last = list.at(-1) ?? { colleague: null, text: "" };
            return [...list.slice(0, -1), { ...last, text: last.text + event.text }];
          });
        } else if (event.type === "asked") {
          setAsking((list) => [...list, event.ask]);
        } else if (event.type === "message" || event.type === "done") {
          setLive([]);
          setAsking([]);
          setMessages((list) => [...(list ?? []), event.message]);
        } else {
          setLive([]);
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
      setLive([]);
      setAsking([]);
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
  const written = live.filter((part) => part.text !== "");
  const writer = live.at(-1)?.colleague ?? null;
  const unanswered = !busy && sending === null && messages?.at(-1)?.role === "user";
  // Бутоните са на последния въпрос, докато потребителят не е писал след него. Съобщение
  // като „готов“ след въпроса не ги маха (#188).
  const lastQuestion = messages?.findLastIndex((message) => message.choices?.length) ?? -1;
  const answered = messages?.slice(lastQuestion + 1).some((message) => message.role === "user");
  const choices =
    !busy && sending === null && lastQuestion >= 0 && !answered
      ? (messages?.[lastQuestion]?.choices ?? [])
      : [];
  // Документът отива при колегата, с когото се говори в момента.
  const attachment = useDocuments({
    api: documents,
    colleague: messages?.findLast((message) => message.role === "assistant")?.colleague ?? null,
    disabled: busy || messages === null,
    lastMessageId: messages?.at(-1)?.id,
    onMessages: (added) => setMessages((list) => [...(list ?? []), ...added]),
    onReady: () => void api.load().then(setMessages, () => {}),
  });

  return (
    <section aria-label={title} className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {messages === null && failure !== "load" && (
          <p role="status" className="text-muted-foreground">
            {t.chat.loading}
          </p>
        )}
        <ul className="flex flex-col gap-4">
          {messages?.map((message) => (
            <Message
              key={message.id}
              from={message.role}
              text={message.text}
              colleague={message.colleague}
              asks={message.asks}
              preview={
                message.buildId !== undefined && message.panelPreview !== undefined
                  ? { buildId: message.buildId, key: message.panelPreview }
                  : undefined
              }
              proposals={message.proposals}
            />
          ))}
          {sending !== null && <Message from="user" text={sending} />}
          {asking.length > 0 && (
            <li>
              <AskedLines asks={asking} />
            </li>
          )}
          {written.map((part, index) => (
            <Message
              // biome-ignore lint/suspicious/noArrayIndexKey: списъкът само расте, докато се пише
              key={index}
              from="assistant"
              text={part.text}
              colleague={part.colleague}
              streaming={index === written.length - 1}
            />
          ))}
        </ul>
        {choices.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: група бутони, не полета на форма
          <div role="group" aria-label={t.chat.choose} className="mt-3 flex flex-wrap gap-2">
            {choices.map((name) => (
              <Button key={name} onClick={() => void send(name)}>
                {name}
              </Button>
            ))}
          </div>
        )}
        {busy && (
          <p role="status" className="mt-4 text-muted-foreground text-sm">
            {writer ? t.chat.colleagueWriting(writer.name) : t.chat.writing}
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
        {attachment.notice}
        <Composer
          leading={attachment.attach}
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

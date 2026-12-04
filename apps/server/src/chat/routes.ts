import type {
  ChatConversationsResponse,
  ChatHistoryResponse,
  ChatMessage,
  ChatStreamEvent,
} from "@kolega/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import { pauseBuild } from "../builder/builder.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import type { DocumentService } from "../documents/service.ts";
import { listCatalogue } from "../modules/store.ts";
import { ToolCallError } from "./agent.ts";
import { proposalRoutes } from "./proposal-routes.ts";
import {
  addMessage,
  currentConversation,
  describeConversation,
  ensureConversation,
  findConversation,
  listConversations,
  listMessages,
  openChat,
  startNewChat,
} from "./store.ts";
import { nameConversationLater } from "./titles.ts";
import { runTurn, type TurnDeps } from "./turn.ts";

const sendRequest = z.object({ text: z.string().trim().min(1) });

/** Номерът на разговора от `?razgovor=` (#210). Няма го: `null`; не е число: `false`. */
function conversationParam(c: Context): number | null | false {
  const raw = c.req.query("razgovor");
  if (raw === undefined || raw === "") {
    return null;
  }
  return /^\d+$/.test(raw) ? Number(raw) : false;
}

export function chatRoutes(deps: TurnDeps & { documents?: DocumentService }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  /**
   * Отговорът на KOLEGA или на колега като поток от събития, по едно на ред. Отговорът се
   * записва чак когато е цял; при грешка от модела записаното дотук остава и може да се опита пак.
   */
  function streamReply(
    c: Context,
    conversation: number,
    saved: ChatMessage | undefined,
    chat?: string,
    answered?: ChatMessage | null,
  ) {
    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("cache-control", "no-cache");
    return stream(c, async (out) => {
      // Ако браузърът се е откачил, писането пада тихо, а отговорът пак се записва.
      const emit = (event: ChatStreamEvent) =>
        out.write(`${JSON.stringify(event)}\n`).then(
          () => {},
          () => {},
        );

      if (saved) {
        await emit({ type: "user-message", message: saved });
      }
      if (answered) {
        // Отговор на въпрос за документ: отговаря колегата без модел.
        await emit({ type: "done", message: answered });
        return;
      }
      try {
        await runTurn(deps, ownerId, { emit, chat, conversation });
      } catch (error) {
        // Причината остава тук: към браузъра не тръгва текст от доставчика на модела.
        console.error("Чатът не успя да отговори:", error);
        await emit(
          error instanceof ToolCallError
            ? { type: "error", reason: "tool-calls" }
            : { type: "error" },
        );
        return;
      }
      // Заглавието се прави след отговора и не задържа потока: полето за писане се освобождава веднага.
      nameConversationLater(deps, ownerId, conversation);
    });
  }

  app.route("/proposals", proposalRoutes(deps, ownerId));

  /** Колегата с отделен чат. Няма го (или е в кошчето): `undefined`. */
  async function colleagueChat(moduleId: string): Promise<string | undefined> {
    const catalogue = await listCatalogue(deps.db, ownerId);
    return catalogue.some((entry) => entry.moduleId === moduleId) ? moduleId : undefined;
  }

  /**
   * Разговорът от `?razgovor=` в този чат, или текущият. Непознат или от друг чат: `undefined`.
   */
  async function conversationOf(c: Context, chat?: string): Promise<number | undefined> {
    const id = conversationParam(c);
    if (id === false) {
      return undefined;
    }
    if (id === null) {
      return ensureConversation(deps.db, ownerId, chat ?? null);
    }
    return (await findConversation(deps.db, ownerId, chat ?? null, id))?.id;
  }

  /** Съобщение от потребителя в главния чат (`chat` липсва) или в отделния чат на колега. */
  async function send(c: Context, chat?: string) {
    const body = sendRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) {
      return c.json({ error: "invalid-message" }, 400);
    }
    const conversation = await conversationOf(c, chat);
    if (conversation === undefined) {
      return c.json({ error: "not-found" }, 404);
    }
    const saved = await addMessage(deps.db, ownerId, "user", body.data.text, {
      chat,
      conversation,
    });
    const answered = await deps.documents?.answer(
      ownerId,
      body.data.text,
      chat ?? null,
      conversation,
    );
    return streamReply(c, conversation, saved, chat, answered);
  }

  /** Нов опит за отговор на последното съобщение, останало без отговор. */
  async function retry(c: Context, chat?: string) {
    const conversation = await conversationOf(c, chat);
    if (conversation === undefined) {
      return c.json({ error: "not-found" }, 404);
    }
    const history = await listMessages(deps.db, ownerId, chat ?? null, conversation);
    if (history.at(-1)?.role !== "user") {
      return c.json({ error: "nothing-to-retry" }, 409);
    }
    return streamReply(c, conversation, undefined, chat);
  }

  /** Разговорът за показване: съобщенията и какъв разговор е. */
  async function history(
    c: Context,
    chat: string | undefined,
    messages: (conversation: number | undefined) => Promise<ChatMessage[]>,
  ) {
    const id = conversationParam(c);
    const row =
      id === false
        ? undefined
        : id === null
          ? undefined
          : await findConversation(deps.db, ownerId, chat ?? null, id);
    if (id === false || (id !== null && !row)) {
      return c.json({ error: "not-found" }, 404);
    }
    const loaded = await messages(row?.id);
    const shown = row ?? (await currentConversation(deps.db, ownerId, chat ?? null));
    return c.json({
      messages: loaded,
      ...(shown ? { conversation: await describeConversation(deps.db, shown) } : {}),
    } satisfies ChatHistoryResponse);
  }

  /** Разговорите във всички чатове за менюто (#210). Чатовете на колеги от кошчето не влизат. */
  app.get("/razgovori", async (c) => {
    const [all, catalogue] = await Promise.all([
      listConversations(deps.db, ownerId),
      listCatalogue(deps.db, ownerId),
    ]);
    const colleagues = new Set(catalogue.map((entry) => entry.moduleId));
    const conversations = all.filter((item) => item.chat === null || colleagues.has(item.chat));
    return c.json({ conversations } satisfies ChatConversationsResponse);
  });

  app.get("/", (c) =>
    history(c, undefined, (conversation) => openChat(deps.db, ownerId, conversation)),
  );
  app.post("/messages", (c) => send(c));
  app.post("/retry", (c) => retry(c));
  /** „Нов разговор“ (#180). Строенето е само в главния чат: то става чернова. */
  app.post("/new", async (c) => {
    await deps.db.transaction(async (tx) => {
      await startNewChat(tx, ownerId, null);
      await pauseBuild(tx, ownerId);
    });
    return history(c, undefined, () => listMessages(deps.db, ownerId));
  });

  /**
   * Отделният чат на колега (#67): съобщенията са само негови, а записите и паметта
   * са общи с главния чат. Започва празен, без представяне.
   */
  app.get("/kolegi/:moduleId", async (c) => {
    const chat = await colleagueChat(c.req.param("moduleId"));
    if (!chat) {
      return c.json({ error: "not-found" }, 404);
    }
    return history(c, chat, (conversation) => listMessages(deps.db, ownerId, chat, conversation));
  });
  app.post("/kolegi/:moduleId/messages", async (c) => {
    const chat = await colleagueChat(c.req.param("moduleId"));
    return chat ? send(c, chat) : c.json({ error: "not-found" }, 404);
  });
  app.post("/kolegi/:moduleId/new", async (c) => {
    const chat = await colleagueChat(c.req.param("moduleId"));
    if (!chat) {
      return c.json({ error: "not-found" }, 404);
    }
    await startNewChat(deps.db, ownerId, chat);
    return history(c, chat, () => listMessages(deps.db, ownerId, chat));
  });
  app.post("/kolegi/:moduleId/retry", async (c) => {
    const chat = await colleagueChat(c.req.param("moduleId"));
    return chat ? retry(c, chat) : c.json({ error: "not-found" }, 404);
  });

  return app;
}

import type { ChatHistoryResponse, ChatMessage, ChatStreamEvent } from "@kolega/shared";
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
import { carryPendingProposals } from "./proposals.ts";
import { addMessage, listMessages, openChat, startNewChat } from "./store.ts";
import { runTurn, type TurnDeps } from "./turn.ts";

const sendRequest = z.object({ text: z.string().trim().min(1) });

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
    saved: ChatMessage | undefined,
    chat?: string,
    answered?: ChatMessage[] | null,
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
        // Отговор на въпрос за документ: отговаря колегата без модел. След него може да
        // има въпрос за следващия чакащ документ (#188).
        for (const [index, message] of answered.entries()) {
          await emit({ type: index === answered.length - 1 ? "done" : "message", message });
        }
        return;
      }
      try {
        await runTurn(deps, ownerId, { emit, chat });
      } catch (error) {
        // Причината остава тук: към браузъра не тръгва текст от доставчика на модела.
        console.error("Чатът не успя да отговори:", error);
        await emit(
          error instanceof ToolCallError
            ? { type: "error", reason: "tool-calls" }
            : { type: "error" },
        );
      }
    });
  }

  app.route("/proposals", proposalRoutes(deps, ownerId));

  /** Колегата с отделен чат. Няма го (или е в кошчето): `undefined`. */
  async function colleagueChat(moduleId: string): Promise<string | undefined> {
    const catalogue = await listCatalogue(deps.db, ownerId);
    return catalogue.some((entry) => entry.moduleId === moduleId) ? moduleId : undefined;
  }

  /** Съобщение от потребителя в главния чат (`chat` липсва) или в отделния чат на колега. */
  async function send(c: Context, chat?: string) {
    const body = sendRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) {
      return c.json({ error: "invalid-message" }, 400);
    }
    const saved = await addMessage(deps.db, ownerId, "user", body.data.text, { chat });
    const answered = await deps.documents?.answer(ownerId, body.data.text, chat ?? null);
    return streamReply(c, saved, chat, answered);
  }

  /** Нов опит за отговор на последното съобщение, останало без отговор. */
  async function retry(c: Context, chat?: string) {
    const history = await listMessages(deps.db, ownerId, chat ?? null);
    if (history.at(-1)?.role !== "user") {
      return c.json({ error: "nothing-to-retry" }, 409);
    }
    return streamReply(c, undefined, chat);
  }

  app.get("/", async (c) => {
    const messages = await openChat(deps.db, ownerId);
    return c.json({ messages } satisfies ChatHistoryResponse);
  });
  app.post("/messages", (c) => send(c));
  app.post("/retry", (c) => retry(c));
  /** „Нов разговор“ (#180). Строенето е само в главния чат: то става чернова. */
  app.post("/new", async (c) => {
    await deps.db.transaction(async (tx) => {
      await startNewChat(tx, ownerId, null);
      await pauseBuild(tx, ownerId);
      await carryPendingProposals(tx, ownerId, null);
    });
    // Въпросът за чакащ документ е последен, за да се приеме отговорът на него (#182).
    await deps.documents?.askAgain(ownerId, null);
    return c.json({ messages: await listMessages(deps.db, ownerId) } satisfies ChatHistoryResponse);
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
    const messages = await listMessages(deps.db, ownerId, chat);
    return c.json({ messages } satisfies ChatHistoryResponse);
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
    await deps.db.transaction(async (tx) => {
      await startNewChat(tx, ownerId, chat);
      await carryPendingProposals(tx, ownerId, chat);
    });
    await deps.documents?.askAgain(ownerId, chat);
    const messages = await listMessages(deps.db, ownerId, chat);
    return c.json({ messages } satisfies ChatHistoryResponse);
  });
  app.post("/kolegi/:moduleId/retry", async (c) => {
    const chat = await colleagueChat(c.req.param("moduleId"));
    return chat ? retry(c, chat) : c.json({ error: "not-found" }, 404);
  });

  return app;
}

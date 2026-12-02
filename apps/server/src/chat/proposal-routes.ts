import type { ChatProposalResponse } from "@kolega/shared";
import { Hono } from "hono";
import { z } from "zod";
import { DataError } from "../data/entry.ts";
import type { Db } from "../db/client.ts";
import { decideProposal, ProposalError } from "./proposals.ts";

const decisionRequest = z.object({ decision: z.enum(["accept", "decline"]) });

/** `POST /api/chat/proposals/:id`: потребителят приема или отказва предложение (#66). */
export function proposalRoutes(deps: { db: Db }, ownerId: string) {
  const app = new Hono();

  app.post("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const body = decisionRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!Number.isSafeInteger(id) || !body.success) {
      return c.json({ error: "invalid-decision" }, 400);
    }
    try {
      const proposal = await decideProposal(deps.db, ownerId, id, body.data.decision);
      return c.json({ proposal } satisfies ChatProposalResponse);
    } catch (error) {
      if (error instanceof ProposalError) {
        return c.json({ error: error.code }, error.code === "decided" ? 409 : 404);
      }
      if (error instanceof DataError) {
        return c.json({ error: error.code, message: error.message }, 422);
      }
      throw error;
    }
  });

  return app;
}

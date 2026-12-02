import { z } from "zod";
import type { AgentTool } from "../chat/agent.ts";
import type { Db } from "../db/client.ts";
import { t } from "../i18n/bg.ts";
import { addFact, listFacts, MAX_FACT_LENGTH, type MemoryScope } from "./store.ts";

/** С този tool KOLEGA и колегите записват факт в своята памет. */
export const REMEMBER_TOOL = "remember_fact";

/** Паметта на един участник в чата: какво знае от преди и с какво записва ново. */
export type AgentMemory = {
  /** Инструкциите на участника, допълнени с паметта му. */
  instructions(base: string): string;
  tools: Record<string, AgentTool>;
};

/**
 * Зарежда паметта на KOLEGA (`moduleId: null`) или на колега. Колегата вижда и пише само
 * в своята памет, а KOLEGA само в общата: факт на един колега не стига до друг.
 */
export async function openMemory(db: Db, scope: MemoryScope): Promise<AgentMemory> {
  const facts = await listFacts(db, scope);
  return {
    instructions: (base) =>
      [base, "", ...t.memory.instructions(facts.map((fact) => fact.text))].join("\n"),
    tools: {
      [REMEMBER_TOOL]: {
        description: t.memory.tool,
        inputSchema: z.strictObject({ fact: z.string().trim().min(1).max(MAX_FACT_LENGTH) }),
        // Строгият режим на доставчика може да не приема граници на дължината; Zod ги пази.
        strict: false,
        execute: async ({ fact }: { fact: string }) => {
          await addFact(db, scope, fact);
          return { ok: true };
        },
      },
    },
  };
}

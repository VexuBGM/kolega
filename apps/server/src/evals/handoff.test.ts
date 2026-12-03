import { describe, expect, it } from "vitest";
import { HANDOFF_TOOL } from "../chat/colleagues.ts";
import { loadConfig } from "../config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { HANDOFF_MESSAGE, runHandoffEval } from "./handoff.ts";
import { type LedgerEntry, memoryLedger } from "./ledger.ts";

const now = new Date("2026-12-01T22:00:00.000Z");

/** Пуска проверката за предаването с фалшив модел на мястото на Claude. */
async function run(options: {
  env: Record<string, string>;
  answers?: FakeReply[];
  spent?: LedgerEntry[];
}) {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const ledger = memoryLedger(options.spent ?? []);
  const result = await runHandoffEval({
    config: loadConfig(options.env),
    env: options.env,
    // KOLEGA и колегите са на един и същ модел, затова отговорите са в една опашка.
    providers: {
      anthropic: createFakeProvider({ "claude-sonnet-5-5": options.answers ?? [] }, { calls }),
    },
    ledger,
    now: () => now,
    log: (line) => lines.push(line),
  });
  return { result, calls, lines, entries: await ledger.read() };
}

const withKey = { KOLEGA_ANTHROPIC_API_KEY: "ключ-за-теста" };
const handoff = { toolCalls: [{ toolName: HANDOFF_TOOL, input: { colleagues: ["Треньор"] } }] };

describe("pnpm eval: предаване към колега", () => {
  it("минава, когато KOLEGA предаде на Треньора и той отговори", async () => {
    const { result, calls, lines } = await run({
      env: withKey,
      answers: [handoff, "Браво! Записах 5 км за 30 минути."],
    });

    expect(result.status).toBe("passed");
    expect(calls).toHaveLength(2);
    // Първо пита KOLEGA със съобщение за тренировка, после отговаря Треньорът.
    expect(String(calls[0]?.options.prompt[0]?.content)).toContain("KOLEGA");
    expect(JSON.stringify(calls[0]?.options.prompt.at(-1)?.content)).toContain(HANDOFF_MESSAGE);
    expect(String(calls[1]?.options.prompt[0]?.content)).toContain("Треньор");
    expect(lines.join("\n")).toContain("Браво! Записах 5 км за 30 минути.");
  });

  it("пада, когато KOLEGA отговори сам, вместо да предаде", async () => {
    const { result } = await run({ env: withKey, answers: ["Браво за бягането!"] });

    expect(result.status).toBe("failed");
  });

  it("пада, когато моделът не отговори", async () => {
    const { result } = await run({ env: withKey, answers: [{ error: "моделът е претоварен" }] });

    expect(result.status).toBe("failed");
  });

  it("без ключ се пропуска, без да вика модел", async () => {
    const { result, calls } = await run({ env: {}, answers: [handoff, "Записах."] });

    expect(result).toEqual({ status: "skipped", costUsd: 0 });
    expect(calls).toHaveLength(0);
  });

  it("смята разхода от всички извиквания и го записва", async () => {
    const { result, entries } = await run({ env: withKey, answers: [handoff, "Записах."] });

    // Две извиквания по 10 входни и 5 изходни tokens; Sonnet 5.5 е $2 / $10 за 1M (#18).
    const expected = (2 * (10 * 2 + 5 * 10)) / 1_000_000;
    expect(result.costUsd).toBeCloseTo(expected, 10);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.usd).toBeCloseTo(expected, 10);
  });

  it("спира, без да вика модел, когато разходът за нощта е стигнал тавана", async () => {
    const { result, calls } = await run({
      env: withKey,
      answers: [handoff, "Записах."],
      spent: [{ at: new Date(now.getTime() - 3_600_000).toISOString(), usd: 35 }],
    });

    expect(result).toEqual({ status: "over-budget", costUsd: 0 });
    expect(calls).toHaveLength(0);
  });
});

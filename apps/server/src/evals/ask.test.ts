import { describe, expect, it } from "vitest";
import { ASK_TOOL } from "../chat/ask.ts";
import { loadConfig } from "../config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { ASK_MESSAGE, runAskEval } from "./ask.ts";
import { type LedgerEntry, memoryLedger } from "./ledger.ts";

/** Пуска проверката за въпрос към колега с фалшив модел на мястото на Claude. */
async function run(options: {
  env: Record<string, string>;
  answers?: FakeReply[];
  spent?: LedgerEntry[];
}) {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const ledger = memoryLedger(options.spent ?? []);
  const result = await runAskEval({
    config: loadConfig(options.env),
    env: options.env,
    // Всички роли са на един и същ модел, затова отговорите са в една опашка.
    providers: {
      anthropic: createFakeProvider({ "claude-sonnet-5-5": options.answers ?? [] }, { calls }),
    },
    ledger,
    log: (line) => lines.push(line),
  });
  return { result, calls, lines, entries: await ledger.read() };
}

const withKey = { KOLEGA_ANTHROPIC_API_KEY: "ключ-за-теста" };
const ask = {
  toolCalls: [
    { toolName: ASK_TOOL, input: { colleague: "Организатор", question: "Кога е свободен?" } },
  ],
};

describe("pnpm eval: въпрос към колега", () => {
  it("минава, когато Треньорът попита Организатора и отговори сам", async () => {
    const { result, calls, lines } = await run({
      env: withKey,
      answers: [ask, "В четвъртък след 13:00.", "Свободен си в четвъртък следобед."],
    });

    expect(result.status).toBe("passed");
    expect(calls).toHaveLength(3);
    expect(JSON.stringify(calls[0]?.options.prompt.at(-1)?.content)).toContain(ASK_MESSAGE);
    // Организаторът е получил само въпроса.
    expect(String(calls[1]?.options.prompt[0]?.content)).toContain("Организатор");
    expect(lines.join("\n")).toContain("Свободен си в четвъртък следобед.");
  });

  it("пада, когато Треньорът отговори, без да попита Организатора", async () => {
    const { result } = await run({ env: withKey, answers: ["Тренирай в четвъртък."] });

    expect(result.status).toBe("failed");
  });

  it("без ключ се пропуска, без да вика модел", async () => {
    const { result, calls } = await run({ env: {}, answers: [ask] });

    expect(result).toEqual({ status: "skipped", costUsd: 0 });
    expect(calls).toHaveLength(0);
  });

  it("смята разхода от всички извиквания, и тези на питания колега", async () => {
    const { result, entries } = await run({
      env: withKey,
      answers: [ask, "В четвъртък.", "В четвъртък."],
    });

    const expected = (3 * (10 * 2 + 5 * 10)) / 1_000_000;
    expect(result.costUsd).toBeCloseTo(expected, 10);
    expect(entries[0]?.usd).toBeCloseTo(expected, 10);
  });

  it("спира, без да вика модел, когато разходът за нощта е стигнал тавана", async () => {
    const { result, calls } = await run({
      env: withKey,
      answers: [ask],
      spent: [{ at: new Date(Date.now() - 3_600_000).toISOString(), usd: 35 }],
    });

    expect(result).toEqual({ status: "over-budget", costUsd: 0 });
    expect(calls).toHaveLength(0);
  });
});

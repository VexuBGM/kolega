import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config.ts";
import { createFakeProvider, type FakeAnswer, type FakeCall } from "../models/fake.ts";
import { type FakeOpenAiReply, startFakeOpenAi } from "../models/fake-openai.ts";
import { cyrillicShare } from "./bulgarian.ts";
import { type LedgerEntry, memoryLedger } from "./ledger.ts";
import { runEvals } from "./run.ts";

const now = new Date("2026-12-01T22:00:00.000Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();

/** Пуска `pnpm eval` с фалшив модел на мястото на Claude. */
async function run(options: {
  env: Record<string, string>;
  answers?: FakeAnswer[];
  spent?: LedgerEntry[];
}) {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const ledger = memoryLedger(options.spent ?? []);
  const result = await runEvals({
    config: loadConfig(options.env),
    env: options.env,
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
const bulgarian = "Небето е синьо, защото въздухът разсейва най-силно синята светлина.";

describe("pnpm eval", () => {
  it("без ключ се пропуска, без да вика модел", async () => {
    const { result, calls, lines } = await run({ env: {}, answers: [bulgarian] });

    expect(result).toEqual({ status: "skipped", costUsd: 0 });
    expect(calls).toHaveLength(0);
    expect(lines.join("\n")).toContain("KOLEGA_ANTHROPIC_API_KEY");
  });

  it("с ключ пита KOLEGA общ въпрос и минава при отговор на български", async () => {
    const { result, calls } = await run({ env: withKey, answers: [bulgarian] });

    expect(result.status).toBe("passed");
    expect(calls).toHaveLength(1);
    const prompt = calls[0]?.options.prompt ?? [];
    // Същите инструкции като в приложението и общ въпрос, който не е за колега.
    expect(String(prompt[0]?.content)).toContain("KOLEGA");
    expect(JSON.stringify(prompt.at(-1)?.content)).toContain("небето");
  });

  it("пада, когато отговорът не е на български", async () => {
    const { result, lines } = await run({
      env: withKey,
      answers: ["The sky is blue because air scatters blue light the most."],
    });

    expect(result.status).toBe("failed");
    expect(lines.join("\n")).toContain("The sky is blue");
  });

  it("пада, когато моделът не отговори", async () => {
    const { result } = await run({ env: withKey, answers: [{ error: "моделът е претоварен" }] });

    expect(result.status).toBe("failed");
  });

  it("смята разхода от tokens и го записва", async () => {
    const { result, entries, lines } = await run({ env: withKey, answers: [bulgarian] });

    // Фалшивият модел отчита 10 входни и 5 изходни tokens; Sonnet 5.5 е $2 / $10 за 1M (#18).
    const expected = (10 * 2 + 5 * 10) / 1_000_000;
    expect(result.costUsd).toBeCloseTo(expected, 10);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.usd).toBeCloseTo(expected, 10);
    expect(entries[0]?.at).toBe(now.toISOString());
    expect(lines.join("\n")).toContain("$");
  });

  it("спира, без да вика модел, когато разходът за нощта е стигнал тавана", async () => {
    const { result, calls, entries } = await run({
      env: withKey,
      answers: [bulgarian],
      spent: [
        { at: hoursAgo(3), usd: 20 },
        { at: hoursAgo(1), usd: 15 },
      ],
    });

    expect(result).toEqual({ status: "over-budget", costUsd: 0 });
    expect(calls).toHaveLength(0);
    expect(entries).toHaveLength(2);
  });

  it("разходът от предишни нощи не се брои", async () => {
    const { result } = await run({
      env: withKey,
      answers: [bulgarian],
      spent: [{ at: hoursAgo(30), usd: 35 }],
    });

    expect(result.status).toBe("passed");
  });

  it("таванът идва от KOLEGA_EVAL_BUDGET_USD, а без него е 35 долара", async () => {
    const spent = [{ at: hoursAgo(1), usd: 3 }];

    const tight = await run({
      env: { ...withKey, KOLEGA_EVAL_BUDGET_USD: "3" },
      answers: [bulgarian],
      spent,
    });
    const normal = await run({ env: withKey, answers: [bulgarian], spent });

    expect(tight.result.status).toBe("over-budget");
    expect(normal.result.status).toBe("passed");
  });
});

describe("pnpm eval срещу локален модел", () => {
  const closers: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const close of closers.splice(0)) {
      await close();
    }
  });

  /** Пуска `pnpm eval` с истинските доставчици и фалшив OpenAI-съвместим сървър за локалния модел. */
  async function runLocal(options: {
    replies: FakeOpenAiReply[];
    spent?: LedgerEntry[];
    env?: Record<string, string>;
  }) {
    const local = await startFakeOpenAi({
      models: ["локален-модел"],
      replies: { "локален-модел": options.replies },
    });
    closers.push(() => local.close());
    const env = {
      KOLEGA_LOCAL_BASE_URL: local.baseUrl,
      KOLEGA_MODEL_KOLEGA: "local:локален-модел",
      ...options.env,
    };
    const lines: string[] = [];
    const ledger = memoryLedger(options.spent ?? []);
    const result = await runEvals({
      config: loadConfig(env),
      env,
      ledger,
      now: () => now,
      log: (line) => lines.push(line),
    });
    return { result, local, output: lines.join("\n"), entries: await ledger.read() };
  }

  it("минава без ключ за Claude и дава отчет кои сценарии минават", async () => {
    const { result, local, output } = await runLocal({ replies: [bulgarian] });

    expect(result).toEqual({ status: "passed", costUsd: 0 });
    expect(local.requests).toHaveLength(1);
    expect(JSON.stringify(local.requests[0]?.body?.messages)).toContain("небето");
    expect(output).toContain("Отчет за local:локален-модел: 1 от 1 сценария минават.");
    expect(output).toContain("МИНАВА  Чат на български");
    expect(output).not.toContain(local.baseUrl);
  });

  it("отчетът казва кой сценарий не минава", async () => {
    const { result, output } = await runLocal({
      replies: ["The sky is blue because air scatters blue light the most."],
    });

    expect(result.status).toBe("failed");
    expect(output).toContain("0 от 1 сценария минават.");
    expect(output).toContain("НЕ МИНАВА  Чат на български");
  });

  it("локалният модел не струва пари: не се записва разход и таванът не го спира", async () => {
    const spent = [{ at: hoursAgo(1), usd: 35 }];

    const { result, entries } = await runLocal({ replies: [bulgarian], spent });

    expect(result).toEqual({ status: "passed", costUsd: 0 });
    expect(entries).toEqual(spent);
  });

  it("без адрес се пропуска и казва коя променлива липсва", async () => {
    const { result, local, output } = await runLocal({
      replies: [bulgarian],
      env: { KOLEGA_LOCAL_BASE_URL: "" },
    });

    expect(result).toEqual({ status: "skipped", costUsd: 0 });
    expect(local.requests).toHaveLength(0);
    expect(output).toContain("KOLEGA_LOCAL_BASE_URL");
  });

  it("отчет има и за Claude", async () => {
    const { lines } = await run({ env: withKey, answers: [bulgarian] });

    expect(lines.join("\n")).toContain(
      "Отчет за anthropic:claude-sonnet-5-5: 1 от 1 сценария минават.",
    );
  });
});

describe("cyrillicShare", () => {
  it("е близо до 1 за български текст, дори с KOLEGA и числа в него", () => {
    expect(cyrillicShare("Здравей! Аз съм KOLEGA и мога да ти помогна с 3 неща.")).toBeGreaterThan(
      0.8,
    );
  });

  it("е близо до 0 за английски текст", () => {
    expect(cyrillicShare("Hello! I am KOLEGA.")).toBe(0);
  });

  it("е 0 за текст без букви", () => {
    expect(cyrillicShare("123 !?")).toBe(0);
  });
});

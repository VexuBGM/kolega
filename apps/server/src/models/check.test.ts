import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../config.ts";
import { MODEL_CHECKS, runModelCheck } from "./check.ts";
import { type FakeOpenAiBody, type FakeOpenAiReply, startFakeOpenAi } from "./fake-openai.ts";

// `pnpm check:model` срещу фалшив OpenAI-съвместим сървър, пуснат в самия тест.

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

const MODEL = "проба/модел-1";

/** Модел, който прави всичко както трябва: отговаря на български и вика tool с верни аргументи. */
function goodModel(body: FakeOpenAiBody): FakeOpenAiReply {
  if (body.tools?.length) {
    return {
      toolCalls: [{ name: "zapishi_trenirovka", arguments: { vid: "бягане", minuti: 30 } }],
    };
  }
  return body.stream
    ? "Едно, две, три, четири, пет, шест, седем, осем, девет, десет."
    : "След понеделник идва вторник.";
}

async function check(options: {
  reply?: (body: FakeOpenAiBody) => FakeOpenAiReply;
  models?: string[];
  env?: Record<string, string>;
  serverKey?: string;
  closed?: boolean;
  baseUrl?: (url: string) => string;
}) {
  const local = await startFakeOpenAi({
    models: options.models ?? [MODEL, "друг-модел"],
    replies: options.reply ?? goodModel,
    apiKey: options.serverKey,
  });
  if (options.closed) {
    await local.close();
  } else {
    closers.push(() => local.close());
  }
  const lines: string[] = [];
  const result = await runModelCheck({
    config: loadConfig({
      KOLEGA_LOCAL_BASE_URL: (options.baseUrl ?? ((url) => url))(local.baseUrl),
      KOLEGA_MODEL_KOLEGA: `local:${MODEL}`,
      KOLEGA_MODEL_COLLEAGUE: `local:${MODEL}`,
      KOLEGA_MODEL_BUILDER: `local:${MODEL}`,
      KOLEGA_MODEL_CODEGEN: `local:${MODEL}`,
      ...options.env,
    }),
    log: (line) => lines.push(line),
  });
  const checks = result.reports[0]?.checks ?? [];
  return { result, lines, output: lines.join("\n"), checks, local };
}

const statuses = (checks: { status: string }[]) => checks.map((entry) => entry.status);

describe("pnpm check:model", () => {
  it("прави четирите проверки и показва резултата от всяка", async () => {
    const { result, checks, output, local } = await check({});

    expect(result.status).toBe("passed");
    expect(checks.map((entry) => entry.name)).toEqual([
      MODEL_CHECKS.list,
      MODEL_CHECKS.answer,
      MODEL_CHECKS.streaming,
      MODEL_CHECKS.toolCall,
    ]);
    expect(statuses(checks)).toEqual(["passed", "passed", "passed", "passed"]);
    for (const name of Object.values(MODEL_CHECKS)) {
      expect(output).toContain(`РАБОТИ  ${name}`);
    }
    expect(output).toContain("След понеделник идва вторник.");
    expect(output).toContain('"minuti":30');
    expect(output).toContain("4 от 4");

    // Списъкът идва от /v1/models, после: цял отговор, streaming и заявка с tool без принуда.
    expect(local.requests[0]).toMatchObject({ method: "GET", path: "/v1/models" });
    const chats = local.requests.slice(1).map((request) => request.body);
    expect(chats.map((body) => [!!body?.stream, body?.tools?.length ?? 0])).toEqual([
      [false, 0],
      [true, 0],
      [false, 1],
    ]);
    expect(chats[2]?.tool_choice).toBe("auto");
  });

  it("не печата адреса на локалния модел", async () => {
    const { output, local } = await check({});

    expect(output).not.toContain(local.baseUrl);
    expect(output).not.toContain("127.0.0.1");
  });

  it("няма връзка: казва го на първата проверка и пропуска останалите", async () => {
    const { result, checks, output } = await check({ closed: true });

    expect(result.status).toBe("failed");
    expect(statuses(checks)).toEqual(["failed", "skipped", "skipped", "skipped"]);
    expect(checks[0]?.detail).toContain("няма връзка");
    expect(output).toContain(`НЕ РАБОТИ  ${MODEL_CHECKS.list}`);
    expect(output).toContain("KOLEGA_LOCAL_BASE_URL");
    expect(output).not.toContain("127.0.0.1");
    expect(output).toContain("0 от 4");
  });

  it("грешен модел: казва кой липсва и кои са налични", async () => {
    const { result, checks } = await check({ models: ["друг-модел", "трети-модел"] });

    expect(result.status).toBe("failed");
    expect(statuses(checks)).toEqual(["failed", "skipped", "skipped", "skipped"]);
    expect(checks[0]?.detail).toContain("грешен модел");
    expect(checks[0]?.detail).toContain(MODEL);
    expect(checks[0]?.detail).toContain("друг-модел, трети-модел");
  });

  it("моделът не вика tools: пада само четвъртата проверка и казва защо", async () => {
    const { result, checks, output } = await check({
      reply: (body) =>
        body.tools?.length ? "Записах тренировката ти: бягане, 30 минути." : goodModel(body),
    });

    expect(result.status).toBe("failed");
    expect(statuses(checks)).toEqual(["passed", "passed", "passed", "failed"]);
    expect(checks[3]?.detail).toContain("моделът не вика tools");
    expect(output).toContain(`НЕ РАБОТИ  ${MODEL_CHECKS.toolCall}`);
    expect(output).toContain("3 от 4");
  });

  it("tool с невалидни аргументи: пада четвъртата проверка с грешката от Zod", async () => {
    const { checks } = await check({
      reply: (body) =>
        body.tools?.length
          ? { toolCalls: [{ name: "zapishi_trenirovka", arguments: { vid: "бягане" } }] }
          : goodModel(body),
    });

    expect(statuses(checks)).toEqual(["passed", "passed", "passed", "failed"]);
    expect(checks[3]?.detail).toContain("невалидни аргументи");
    expect(checks[3]?.detail).toContain("minuti");
  });

  it("отговор на друг език: пада втората проверка", async () => {
    const { checks } = await check({
      reply: (body) =>
        body.stream || body.tools?.length ? goodModel(body) : "Tuesday comes after Monday.",
    });

    expect(statuses(checks)).toEqual(["passed", "failed", "passed", "passed"]);
    expect(checks[1]?.detail).toContain("не е на български");
  });

  it("отговор наведнъж: пада третата проверка", async () => {
    const { checks } = await check({
      reply: (body) => (body.stream ? "Едно-две-три." : goodModel(body)),
    });

    expect(statuses(checks)).toEqual(["passed", "passed", "failed", "passed"]);
    expect(checks[2]?.detail).toContain("наведнъж");
  });

  it("отказан ключ: казва коя променлива да се провери", async () => {
    const { checks } = await check({ serverKey: "test-key" });

    expect(checks[0]?.status).toBe("failed");
    expect(checks[0]?.detail).toContain("KOLEGA_LOCAL_API_KEY");
  });

  it("с верния ключ минава", async () => {
    const { result } = await check({
      serverKey: "test-key",
      env: { KOLEGA_LOCAL_API_KEY: "test-key" },
    });

    expect(result.status).toBe("passed");
  });

  it("адрес без /v1: подсказва как изглежда адресът", async () => {
    const { checks } = await check({ baseUrl: (url) => url.replace(/\/v1$/, "") });

    expect(checks[0]?.status).toBe("failed");
    expect(checks[0]?.detail).toContain("/v1");
  });

  it("без адрес казва коя променлива липсва", async () => {
    const lines: string[] = [];
    const result = await runModelCheck({
      config: loadConfig({ KOLEGA_MODEL_KOLEGA: `local:${MODEL}` }),
      log: (line) => lines.push(line),
    });

    expect(result.status).toBe("failed");
    expect(lines.join("\n")).toContain("KOLEGA_LOCAL_BASE_URL");
  });

  it("проверява само локалните модели, а за Claude не вика нищо", async () => {
    const { result, output, local } = await check({
      env: { KOLEGA_MODEL_BUILDER: "", KOLEGA_MODEL_CODEGEN: "local:друг-модел" },
    });

    expect(result.status).toBe("passed");
    expect(result.reports.map((report) => [report.model, report.roles])).toEqual([
      [MODEL, ["kolega", "colleague"]],
      ["друг-модел", ["codegen"]],
    ]);
    expect(output).toContain("builder: anthropic:claude-sonnet-5-5");
    expect(output).toContain("8 от 8");
    expect(local.requests).toHaveLength(8);
  });

  it("без нито една роля с локален модел няма какво да провери", async () => {
    const lines: string[] = [];
    const result = await runModelCheck({
      config: loadConfig({}),
      log: (line) => lines.push(line),
      fetch: () => {
        throw new Error("не бива да се вика");
      },
    });

    expect(result.status).toBe("nothing-to-check");
    expect(lines.join("\n")).toContain("local:");
  });
});

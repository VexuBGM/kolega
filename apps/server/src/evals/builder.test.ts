import { describe, expect, it } from "vitest";
import { BUILD_TOOL, FINISH_TOOL, UPDATE_TOOL } from "../builder/names.ts";
import { loadConfig } from "../config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { runBuilderEval } from "./builder.ts";
import { memoryLedger } from "./ledger.ts";

const now = new Date("2026-12-01T22:00:00.000Z");
const withKey = { KOLEGA_ANTHROPIC_API_KEY: "ключ-за-теста" };

async function run(env: Record<string, string>, answers: FakeReply[]) {
  const calls: FakeCall[] = [];
  const lines: string[] = [];
  const result = await runBuilderEval({
    config: loadConfig(env),
    env,
    // KOLEGA и строителят са на един и същ модел, затова отговорите са в една опашка.
    // Пишещият кода е на друг: панелът се строи веднага след резюмето.
    providers: {
      anthropic: createFakeProvider(
        { "claude-sonnet-5-5": answers, "claude-opus-5-5": [PANEL] },
        { calls },
      ),
    },
    ledger: memoryLedger([]),
    now: () => now,
    log: (line) => lines.push(line),
  });
  return { result, calls, lines };
}

const call = (toolName: string, input: unknown = {}) => ({ toolCalls: [{ toolName, input }] });
const spec = {
  name: "Финанси",
  description: "Пази сметка на разходите ти.",
  recordTypes: [{ name: "разход", fields: [{ name: "сума", type: "number", required: true }] }],
  purposes: ["Да знам за какво харча."],
  instructions: "Записвай разходите в левове.",
  panel: "Сборът за месеца.",
};
const PANEL = [
  "```tsx",
  "export default function Panel() {",
  "  return <p>Финанси</p>;",
  "}",
  "```",
].join(String.fromCharCode(10));
const untilDetail: FakeReply[] = [
  "Да ти направя ли колега за разходите?",
  call(BUILD_TOOL, { request: "Колега за разходите.", name: "Финанси" }),
];

describe("pnpm eval: строителят с „ти реши“", () => {
  it("минава, когато строителят стигне до валидна спецификация без въпроси", async () => {
    const { result, calls } = await run(withKey, [
      ...untilDetail,
      call(UPDATE_TOOL, { ...spec, proposed: ["panel"] }),
      call(FINISH_TOOL),
    ]);

    expect(result.status).toBe("passed");
    // Четири извиквания за разговора и едно за кода на панела.
    expect(calls).toHaveLength(5);
    expect(result.costUsd).toBeGreaterThan(0);
  });

  it("пада, когато строителят пита, вместо да реши сам", async () => {
    const { result } = await run(withKey, [...untilDetail, "Какво искаш да записваш?"]);

    expect(result.status).toBe("failed");
  });

  it("без ключ се пропуска, без да вика модел", async () => {
    const { result, calls } = await run({}, untilDetail);

    expect(result).toEqual({ status: "skipped", costUsd: 0 });
    expect(calls).toHaveLength(0);
  });
});

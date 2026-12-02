import { describe, expect, it } from "vitest";
import { BUILD_TOOL, FINISH_TOOL, UPDATE_TOOL } from "../builder/names.ts";
import { loadConfig } from "../config.ts";
import { createFakeProvider, type FakeReply } from "../models/fake.ts";
import { memoryLedger } from "./ledger.ts";
import { PANEL_REQUESTS, runPanelEval } from "./panel.ts";

const now = new Date("2026-12-01T22:00:00.000Z");
const withKey = { KOLEGA_ANTHROPIC_API_KEY: "ключ-за-теста" };
const call = (toolName: string, input: unknown = {}) => ({ toolCalls: [{ toolName, input }] });

const spec = {
  name: "Финанси",
  description: "Пази сметка на разходите ти.",
  recordTypes: [{ name: "разход", fields: [{ name: "сума", type: "number", required: true }] }],
  purposes: ["Да знам за какво харча."],
  instructions: "Записвай разходите в левове.",
  panel: "Сборът на разходите.",
};
const panel = `\`\`\`tsx
import { NumberCard, useRecords } from "@kolega/panel";

export default function Panel() {
  const spent = useRecords({ type: "разход", aggregate: "сума" });
  return (
    <main className="panel">
      <NumberCard label="Похарчено" value={spent.data?.sum ?? 0} unit="лв" />
    </main>
  );
}
\`\`\``;

async function run(env: Record<string, string>, codegen: FakeReply[]) {
  const lines: string[] = [];
  const talk: FakeReply[] = PANEL_REQUESTS.flatMap(() => [
    "Да ти направя ли колега?",
    call(BUILD_TOOL, { request: "Колега за разходите.", name: "Финанси" }),
    call(UPDATE_TOOL, spec),
    call(FINISH_TOOL),
  ]);
  const result = await runPanelEval({
    config: loadConfig(env),
    env,
    // KOLEGA и строителят са на един модел, пишещият кода на друг.
    providers: {
      anthropic: createFakeProvider({ "claude-sonnet-5-5": talk, "claude-opus-5-5": codegen }),
    },
    ledger: memoryLedger([]),
    now: () => now,
    log: (line) => lines.push(line),
  });
  return { result, lines };
}

describe("pnpm eval: панелът от строителя", () => {
  it("без ключ се пропуска", async () => {
    const { result } = await run({}, []);
    expect(result.status).toBe("skipped");
  });

  it("минава, когато трите панела се събират и се показват в браузър без грешка", async () => {
    const { result, lines } = await run(withKey, [panel, panel, panel]);
    expect(lines.join("\n")).toContain("3 от 3 панела минават");
    expect(lines.join("\n")).toContain("Похарчено");
    expect(result.status).toBe("passed");
  }, 120_000);
});

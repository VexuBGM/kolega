import { loadConfig } from "../config.ts";
import { runAskEval } from "./ask.ts";
import { runBuilderEval } from "./builder.ts";
import { runHandoffEval } from "./handoff.ts";
import { fileLedger } from "./ledger.ts";
import { runPanelEval } from "./panel.ts";
import { runEvals } from "./run.ts";

// `pnpm eval`: проверки с истински модел. Не е част от `pnpm check`.
const options = {
  config: loadConfig(process.env),
  env: process.env,
  ledger: fileLedger(".data/eval-spend.json"),
  log: (line: string) => console.log(line),
};
const scenarios = {
  chat: runEvals,
  handoff: runHandoffEval,
  builder: runBuilderEval,
  ask: runAskEval,
  panel: runPanelEval,
};
// `pnpm eval panel` пуска само избраните сценарии, без имена пуска всички.
const chosen = process.argv.slice(2);
const results = [];
for (const [name, run] of Object.entries(scenarios)) {
  if (chosen.length === 0 || chosen.includes(name)) {
    results.push(await run(options));
  }
}

process.exitCode = results.some((result) => result.status === "failed") ? 1 : 0;

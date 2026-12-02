import { loadConfig } from "../config.ts";
import { runAskEval } from "./ask.ts";
import { runBuilderEval } from "./builder.ts";
import { runHandoffEval } from "./handoff.ts";
import { fileLedger } from "./ledger.ts";
import { runEvals } from "./run.ts";

// `pnpm eval`: проверки с истински модел. Не е част от `pnpm check`.
const options = {
  config: loadConfig(process.env),
  env: process.env,
  ledger: fileLedger(".data/eval-spend.json"),
  log: (line: string) => console.log(line),
};
const results = [
  await runEvals(options),
  await runHandoffEval(options),
  await runBuilderEval(options),
  await runAskEval(options),
];

process.exitCode = results.some((result) => result.status === "failed") ? 1 : 0;

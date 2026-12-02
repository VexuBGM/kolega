import { loadConfig } from "../config.ts";
import { runModelCheck } from "./check.ts";

// `pnpm check:model`: проверява локалния модел от `.env`. Не е част от `pnpm check`.
const result = await runModelCheck({
  config: loadConfig(process.env),
  log: (line) => console.log(line),
});

process.exitCode = result.status === "passed" ? 0 : 1;

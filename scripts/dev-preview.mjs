// `pnpm dev` за preview панела в Claude: stdin е затворен, иначе сървърът понякога засича без терминал.
// Ключът и базата идват от .env както при `pnpm dev`.
import { spawn } from "node:child_process";

const run = (cmd) => spawn(cmd, { stdio: ["ignore", "inherit", "inherit"], shell: true });
const children = [run("pnpm --filter @kolega/server dev"), run("pnpm --filter @kolega/web dev --bypass-lock")];
for (const child of children)
  child.on("exit", (code) => {
    for (const other of children) other.kill();
    process.exit(code ?? 0);
  });

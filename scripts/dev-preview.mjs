// `pnpm dev` за preview панела в Claude (#135).
// - stdin е затворен, иначе сървърът понякога засича без терминал;
// - сървърът е без `node --watch`, който там се рестартира безкрай от промени в node_modules;
// - PORT от preview панела не стига до сървъра, за да не заеме порта на приложението.
// Ключът и базата идват от .env както при `pnpm dev`.
import { spawn } from "node:child_process";

const { PORT: _fromPreview, ...env } = process.env;
const root = new URL("..", import.meta.url);
const run = (cmd, cwd) =>
  spawn(cmd, {
    env,
    cwd: new URL(`${cwd}/`, root),
    stdio: ["ignore", "inherit", "inherit"],
    shell: true,
  });
const children = [
  run("node --env-file-if-exists=../../.env src/main.ts --sample", "apps/server"),
  run("npx vite", "apps/web"),
];
for (const child of children)
  child.on("exit", (code) => {
    for (const other of children) other.kill();
    process.exit(code ?? 0);
  });

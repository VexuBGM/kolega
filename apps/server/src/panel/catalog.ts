import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import {
  cspOf,
  type PanelBuild,
  type PanelBuilder,
  panelBuildKey,
  panelRuntimeDir,
} from "./build.ts";

/**
 * Каталогът на панела от страната на сървъра: описанието на блоковете за
 * строителя и страницата, която показва всички блокове.
 */

const blocksDir = join(panelRuntimeDir, "src/blocks");

const INTRO = `# Каталог на панела

Панелът е един TSX файл с \`export default function Panel()\`. Блоковете се внасят от \
\`import { ... } from "@kolega/panel"\`. Друго не може да се внася освен \`react\`.

Данните идват само през общия вход: \`useRecords({ type, where?, period?, aggregate?, limit? })\` \
дава \`{ data, error, loading }\` (\`data.records\`, \`data.count\`, \`data.sum\`, \`data.average\`) и \
се обновява сам при нов запис. Блокът \`Form\` добавя запис сам (\`addRecord\`).

Целите на колегата не са в спецификацията: всеки модул има вграден тип запис \`goal\`. Колегата записва в него и всичко, което потребителят нарича цел. Покажи ги с \`useRecords({ type: "goal", where: { status: "active" } })\`. Полета: \`name\` (текст), \`deadline\` (дата, по желание), \`status\` (\`active\`, \`done\` или \`dropped\`), \`target\` (число), \`measureType\` и \`measureField\` (по желание). Записите, които сочат към цел, имат \`goalId\`. Не измисляй друг тип за цели и не слагай целите в кода.

Подредба: всичко е в \`<main className="panel">\`. Карти с числа са в \`<div className="nums">\` \
(по 2 на ред в тесен панел, по 4 в широк). \`<div className="two">\` е две колони в широк панел \
и една в тесен. \`<div className="stack">\` е колона. Панелът се подрежда според своята ширина.
`;

/**
 * Кодът на блок с еднакви краища на редовете. В Windows git може да запише файловете
 * с CRLF, а тогава типовете не се разпознават и каталогът остава без тях.
 */
async function readSource(path: string): Promise<string> {
  return (await readFile(path, "utf8")).replaceAll("\r\n", "\n");
}

/** Имената на изнесените блокове и файловете им, по реда в `blocks/index.ts`. */
async function blockFiles(): Promise<{ name: string; file: string }[]> {
  const index = await readSource(join(blocksDir, "index.ts"));
  return [...index.matchAll(/^export \{ (\w+)[^}]*\} from "\.\/([\w.]+)";$/gm)].map((match) => ({
    name: match[1] ?? "",
    file: match[2] ?? "",
  }));
}

/** JSDoc точно над `export function <name>(` като обикновен текст. */
function descriptionOf(source: string, name: string): string {
  const at = source.indexOf(`export function ${name}(`);
  const before = source.slice(0, at).trimEnd();
  if (at < 0 || !before.endsWith("*/")) {
    throw new Error(`Блокът ${name} няма описание (JSDoc над функцията).`);
  }
  return before
    .slice(before.lastIndexOf("/**") + 3, -2)
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter((line) => line !== "")
    .join(" ");
}

/** Изнесените типове от файла на блока, както са написани, с коментарите в тях. */
function typesOf(source: string): string {
  const lines = source.split("\n");
  const types: string[] = [];
  for (let start = 0; start < lines.length; start += 1) {
    const line = lines[start] ?? "";
    if (!line.startsWith("export type ")) {
      continue;
    }
    let end = start;
    if (line.endsWith("{")) {
      while (end < lines.length && lines[end] !== "};") {
        end += 1;
      }
    }
    types.push(lines.slice(start, end + 1).join("\n"));
    start = end;
  }
  return types.join("\n\n");
}

/**
 * Описанието на каталога за строителя, генерирано от кода на блоковете: за всеки
 * блок описанието му (JSDoc) и типовете му. Не се пише на ръка, затова не изостава.
 */
export async function panelCatalog(): Promise<string> {
  const sections = [];
  for (const { name, file } of await blockFiles()) {
    const source = await readSource(join(blocksDir, file));
    sections.push(
      `## ${name}\n\n${descriptionOf(source, name)}\n\n\`\`\`ts\n${typesOf(source)}\n\`\`\`\n`,
    );
  }
  return [INTRO, ...sections].join("\n");
}

/** Кодът на панела, който показва всички блокове с примерни данни. */
export function catalogPanelSource(): Promise<string> {
  return readFile(new URL("../modules/samples/katalog.panel.tsx", import.meta.url), "utf8");
}

/**
 * Страницата с всички блокове: събран панел като на всеки колега, със същия CSP.
 * Събира се веднъж за един и същ код.
 */
export function panelCatalogRoutes(deps: { buildPanel: PanelBuilder }) {
  const app = new Hono();
  let cached: { key: string; built: Promise<PanelBuild> } | undefined;

  app.get("/", async (c) => {
    const source = await catalogPanelSource();
    const key = await panelBuildKey(source);
    if (cached?.key !== key) {
      cached = { key, built: deps.buildPanel(source) };
    }
    const built = await cached.built;
    if (!built.ok) {
      cached = undefined;
      return c.text(built.error, 422);
    }
    c.header(
      "Content-Security-Policy",
      `sandbox allow-scripts; ${cspOf(built.html) ?? "default-src 'none'"}; frame-ancestors 'self'`,
    );
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "no-cache");
    return c.html(built.html);
  });

  return app;
}

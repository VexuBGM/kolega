import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, type Plugin } from "esbuild";

/**
 * Сборка на панела: проверка на типовете на TSX кода и събиране с esbuild в един
 * самостоятелен HTML (ADR 0001). Кодът на панела е ненадежден: по-късно го пише
 * модел. Затова HTML-ът носи CSP без мрежа, а кодът може да внася само React и
 * общия вход `@kolega/panel`.
 */

export type PanelBuild = { ok: true; html: string } | { ok: false; error: string };

export type PanelBuilder = (source: string) => Promise<PanelBuild>;

/** Единственото, което кодът на панела може да внася. */
export const PANEL_IMPORTS = ["react", "react/jsx-runtime", "@kolega/panel"] as const;

const SOURCE_FILE = "panel.tsx";

const require = createRequire(import.meta.url);
/** Пакетът, който работи вътре в панела: общият вход и основният стил. */
const runtimeDir = dirname(require.resolve("@kolega/panel/package.json"));
export const panelRuntimeDir = runtimeDir;
const runtimeRequire = createRequire(join(runtimeDir, "package.json"));
const runtimeEntry = join(runtimeDir, "src/index.ts");
const tscBin = join(dirname(require.resolve("typescript/package.json")), "bin/tsc");

/** Мястото на пакет с типове или код, както го вижда пакетът на панела. */
const packageDir = (name: string) => dirname(runtimeRequire.resolve(`${name}/package.json`));

let runtimeFingerprint: Promise<string> | undefined;

/** Отпечатък на всичко, което влиза в HTML-а освен кода на панела. */
function fingerprintRuntime(): Promise<string> {
  runtimeFingerprint ??= (async () => {
    const hash = createHash("sha256");
    const entries = await readdir(join(runtimeDir, "src"), {
      recursive: true,
      withFileTypes: true,
    });
    const files = entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(runtimeDir.length + 1))
      .sort();
    for (const file of ["package.json", ...files]) {
      hash.update(file).update(await readFile(join(runtimeDir, file)));
    }
    hash.update(await readFile(new URL(import.meta.url)));
    return hash.digest("hex");
  })();
  return runtimeFingerprint;
}

/**
 * От какво зависи събраният HTML: кодът на панела и сборката. Докато ключът е
 * същият, записаният в базата HTML важи и панелът не се събира наново.
 */
export async function panelBuildKey(source: string): Promise<string> {
  return createHash("sha256")
    .update(await fingerprintRuntime())
    .update("\0")
    .update(source)
    .digest("hex");
}

/** Проверява типовете на кода с `tsc`. Връща грешките като текст или `undefined`. */
async function checkTypes(source: string): Promise<string | undefined> {
  const dir = await mkdtemp(join(tmpdir(), "kolega-panel-"));
  try {
    const reactTypes = packageDir("@types/react");
    await writeFile(join(dir, SOURCE_FILE), source);
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ES2022",
          lib: ["ES2022", "DOM", "DOM.Iterable"],
          module: "ESNext",
          moduleResolution: "Bundler",
          jsx: "react-jsx",
          strict: true,
          noUncheckedIndexedAccess: true,
          allowImportingTsExtensions: true,
          skipLibCheck: true,
          noEmit: true,
          types: [],
          paths: {
            react: [join(reactTypes, "index.d.ts")],
            "react/jsx-runtime": [join(reactTypes, "jsx-runtime.d.ts")],
            "@kolega/panel": [runtimeEntry],
          },
        },
        files: [SOURCE_FILE],
      }),
    );
    const output = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        [tscBin, "--project", dir, "--pretty", "false"],
        { cwd: dir, maxBuffer: 10 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error && typeof error.code !== "number") {
            reject(error);
          } else {
            resolve(error ? `${stdout}${stderr}`.trim() : "");
          }
        },
      );
    });
    return output === "" ? undefined : output;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const SOURCE_MODULE = "kolega-panel-source";

/** Подава кода на панела на esbuild от паметта и отказва всяко внасяне извън позволените. */
function panelSourcePlugin(source: string): Plugin {
  const allowed: readonly string[] = PANEL_IMPORTS;
  return {
    name: SOURCE_MODULE,
    setup(esbuild) {
      esbuild.onResolve({ filter: new RegExp(`^${SOURCE_MODULE}$`) }, () => ({
        path: SOURCE_FILE,
        namespace: SOURCE_MODULE,
      }));
      esbuild.onResolve({ filter: /^@kolega\/panel$/ }, () => ({ path: runtimeEntry }));
      // Всичко, което внася самият код на панела.
      esbuild.onResolve({ filter: /.*/, namespace: SOURCE_MODULE }, (args) => {
        if (!allowed.includes(args.path)) {
          const list = allowed.join(", ");
          return {
            errors: [
              { text: `Панелът не може да внася „${args.path}“. Позволени са само: ${list}.` },
            ],
          };
        }
        if (args.path === "@kolega/panel") {
          return { path: runtimeEntry };
        }
        return esbuild.resolve(args.path, { kind: args.kind, resolveDir: runtimeDir });
      });
      esbuild.onLoad({ filter: /.*/, namespace: SOURCE_MODULE }, () => ({
        contents: source,
        loader: "tsx",
      }));
    },
  };
}

async function bundle(source: string): Promise<{ script: string } | { error: string }> {
  try {
    const result = await build({
      stdin: {
        contents: `import Panel from "${SOURCE_MODULE}";\nimport { mountPanel } from "@kolega/panel";\nmountPanel(Panel);\n`,
        loader: "ts",
        resolveDir: runtimeDir,
      },
      plugins: [panelSourcePlugin(source)],
      bundle: true,
      write: false,
      format: "iife",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      // С `minify` esbuild сам събира React в режима му за продукция.
      minify: true,
      charset: "utf8",
      legalComments: "none",
      logLevel: "silent",
    });
    const script = result.outputFiles[0]?.text;
    return script === undefined ? { error: "Сборката не върна код." } : { script };
  } catch (error) {
    const failures = (error as { errors?: { text: string }[] }).errors;
    return {
      error: failures?.map((failure) => failure.text).join("\n") || String(error),
    };
  }
}

const sha256Base64 = (text: string) => createHash("sha256").update(text).digest("base64");

/**
 * CSP на панела: нищо не се зарежда отвън и няма мрежа. Върви само този скрипт
 * (по отпечатък) и стиловете в самия документ.
 */
export function panelCsp(script: string): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${sha256Base64(script)}'`,
    "style-src 'unsafe-inline'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** Изважда CSP от събрания HTML, за да го прати сървърът и като header. */
export function cspOf(html: string): string | undefined {
  return /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1];
}

function toHtml(script: string, css: string): string {
  // Затварящ таг вътре в кода би прекъснал елемента <script>.
  const safeScript = script.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");
  const safeCss = css.replaceAll("</style", "<\\/style");
  return [
    "<!doctype html>",
    '<html lang="bg">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${panelCsp(safeScript)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style>${safeCss}</style>`,
    "</head>",
    "<body>",
    '<div id="root"></div>',
    `<script>${safeScript}</script>`,
    "</body>",
    "</html>",
  ].join("\n");
}

/**
 * Събира панела. Код с грешка в типовете или с непозволено внасяне не се събира
 * и грешката се връща като текст.
 */
export const buildPanel: PanelBuilder = async (source) => {
  const typeErrors = await checkTypes(source);
  if (typeErrors) {
    return { ok: false, error: typeErrors };
  }
  const bundled = await bundle(source);
  if ("error" in bundled) {
    return { ok: false, error: bundled.error };
  }
  const css = await readFile(join(runtimeDir, "src/base.css"), "utf8");
  return { ok: true, html: toHtml(bundled.script, css) };
};

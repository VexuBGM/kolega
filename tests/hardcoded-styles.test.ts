import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findHardcodedStyles, type Scales } from "./support/hardcoded-styles.ts";
import { parseThemeScale, TOKENS_PATH } from "./support/tokens.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

function scalesFromTokens(): Scales {
  const css = existsSync(join(root, TOKENS_PATH)) ? read(TOKENS_PATH) : "";
  const keys = (group: string) => new Set(Object.keys(parseThemeScale(css, group)));
  return {
    text: keys("text"),
    radius: keys("radius"),
    spacing: keys("spacing"),
    font: keys("font"),
  };
}

/** Кодът на приложението: всичко в apps/web без тестовете и без файла с tokens. */
function appFiles(dir = "apps/web/src"): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    // С „/“ и на Windows, за да съвпада с TOKENS_PATH.
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      return appFiles(path);
    }
    const isCode = /\.(ts|tsx|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name);
    return isCode && path !== TOKENS_PATH ? [path] : [];
  });
}

describe("проверката за стил, написан направо (#55)", () => {
  const scales: Scales = {
    text: new Set(["sm", "base"]),
    radius: new Set(["lg"]),
    spacing: new Set(["2", "4", "control"]),
    font: new Set(["sans", "display"]),
  };
  const rulesFor = (source: string) => findHardcodedStyles(source, scales).map((f) => f.rule);

  it.each([
    ['<p style={{ color: "#FF5A36" }} />', "цвят, написан направо"],
    ["color: rgb(255 90 54);", "цвят, написан направо"],
    ["--x: oklch(0.5 0.1 20);", "цвят, написан направо"],
    ["<div style={{ width: 380 + 'px', height: '44px' }} />", "размер, написан направо"],
    ["padding: 1.5rem;", "размер, написан направо"],
    ['font-family: "Unbounded";', "шрифт, написан направо"],
    ['<p style={{ fontFamily: "Arial" }} />', "шрифт, написан направо"],
    ['<p className="text-[13px]" />', "произволна стойност в клас на Tailwind"],
    ['<p className="bg-[#fff]" />', "произволна стойност в клас на Tailwind"],
    ['<p className="bg-red-500" />', "цвят от палитрата на Tailwind, не от tokens"],
    ['<p className="text-white" />', "цвят от палитрата на Tailwind, не от tokens"],
    ['<p className="text-3xl" />', "размер на текст извън tokens"],
    ['<p className="rounded-xl" />', "закръгляне извън tokens"],
    ['<p className="rounded" />', "закръгляне извън tokens"],
    ['<p className="p-5" />', "отстояние извън tokens"],
    ['<p className="size-2.5" />', "отстояние извън tokens"],
    ['<p className="-mt-3" />', "отстояние извън tokens"],
    ['<p className="font-mono" />', "шрифт извън tokens"],
  ])("хваща %s", (source, rule) => {
    expect(rulesFor(source)).toContain(rule);
  });

  it.each([
    '<p className="bg-primary text-primary-foreground border-border" />',
    '<p className="text-sm text-base font-display font-semibold" />',
    '<p className="rounded-lg rounded-full rounded-t-lg" />',
    '<p className="p-4 gap-2 h-control w-full min-h-dvh max-w-sm" />',
    '<p className="data-[state=open]:bg-muted grid-cols-2 border-2 flex-1" />',
    '<svg viewBox="0 0 24 24" strokeWidth="2" />',
    "// виж #123 и 12px в прототипа",
    "@media (prefers-color-scheme: dark) {",
  ])("пуска %s", (source) => {
    expect(findHardcodedStyles(source, scales)).toEqual([]);
  });
});

describe("кодът на приложението (#55)", () => {
  it("няма цвят, шрифт или размер, написан направо в компонент", () => {
    const scales = scalesFromTokens();
    const files = [...appFiles(), "apps/web/index.html"];
    expect(files.length).toBeGreaterThan(5);
    const findings = files.flatMap((path) =>
      findHardcodedStyles(read(path), scales).map(
        (finding) => `${path}:${finding.line} ${finding.match} (${finding.rule})`,
      ),
    );
    expect(findings).toEqual([]);
  });

  it("стойностите живеят само във файла с tokens, а той стига до приложението", () => {
    expect(existsSync(join(root, TOKENS_PATH))).toBe(true);
    expect(read("apps/web/src/index.css")).toContain('@import "./styles/tokens.css";');
  });
});

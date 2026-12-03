import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const scripts = (path: string) => JSON.parse(read(path)).scripts as Record<string, string>;

describe("pnpm eval", () => {
  it("е отделна команда, която пуска проверките с истински модел", () => {
    expect(scripts("package.json").eval).toContain("@kolega/server");
    expect(scripts("apps/server/package.json").eval).toContain("src/evals/main.ts");
  });

  it("не е част от pnpm check", () => {
    const all = scripts("package.json");
    for (const name of ["check", "typecheck", "lint", "test", "build", "e2e"]) {
      expect(all[name], name).not.toMatch(/\beval\b/);
    }
  });

  it("не се пуска в GitHub Actions", () => {
    expect(read(".github/workflows/check.yml")).not.toMatch(/pnpm (run )?eval/);
  });

  it("README.md казва как се пуска и че иска ключ", () => {
    const readme = read("README.md");
    expect(readme).toContain("pnpm eval");
    expect(readme).toContain("KOLEGA_ANTHROPIC_API_KEY");
  });
});

describe("pnpm check:model", () => {
  it("е отделна команда, която проверява локалния модел от .env", () => {
    expect(scripts("package.json")["check:model"]).toContain("@kolega/server");
    const script = scripts("apps/server/package.json")["check:model"];
    expect(script).toContain("src/models/check-main.ts");
    expect(script).toContain("--env-file-if-exists=../../.env");
  });

  it("не е част от pnpm check и не се пуска в GitHub Actions", () => {
    const all = scripts("package.json");
    for (const name of ["check", "typecheck", "lint", "test", "build", "e2e"]) {
      expect(all[name], name).not.toContain("check:model");
    }
    expect(read(".github/workflows/check.yml")).not.toContain("check:model");
  });
});

describe("локален модел", () => {
  function files(dir: string): string[] {
    return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return ["node_modules", "dist", ".data"].includes(entry.name) ? [] : files(path);
      }
      return /\.(ts|tsx|md|json|yml|sql|css|html)$/.test(entry.name) ? [path] : [];
    });
  }
  const tracked = () => [
    ...["apps", "packages", "tests", "e2e", "docs", ".github"].flatMap(files),
    "README.md",
    "AGENTS.md",
    "GLOSSARY.md",
    ".env.example",
    "playwright.config.ts",
  ];

  it("README.md казва кои променливи се слагат и как се връща към Claude", () => {
    const section =
      read("README.md")
        .split(/^## Локален модел\s*$/m)[1]
        ?.split(/^## /m)[0] ?? "";
    for (const text of [
      "KOLEGA_LOCAL_BASE_URL=",
      "KOLEGA_LOCAL_API_KEY=",
      "KOLEGA_MODEL_KOLEGA=local:",
      "KOLEGA_MODEL_COLLEAGUE=local:",
      "KOLEGA_MODEL_BUILDER=local:",
      "KOLEGA_MODEL_CODEGEN=local:",
      "pnpm check:model",
      "Връщане към Claude",
      "KOLEGA_ANTHROPIC_API_KEY",
    ]) {
      expect(section, text).toContain(text);
    }
  });

  it("примерните адреси са само на тази машина: в репото няма истински адрес на модел", () => {
    const urls = /https?:\/\/([^\s"'`)>\]/:]+)[^\s"'`)>\]]*\/v1\b/g;
    for (const path of tracked()) {
      for (const [url, host] of read(path).matchAll(urls)) {
        expect(host, `${path}: ${url}`).toMatch(/^(localhost|127\.0\.0\.1)$/);
      }
    }
    expect(read("README.md")).toContain("http://localhost:1234/v1");
    expect(read(".env.example")).toMatch(/^KOLEGA_LOCAL_BASE_URL=$/m);
    expect(read(".env.example")).toMatch(/^KOLEGA_LOCAL_API_KEY=$/m);
  });

  it("в кода няма нищо за един конкретен локален сървър или модел", () => {
    const code = [...files("apps"), ...files("packages")].filter(
      (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
    );
    expect(code.length).toBeGreaterThan(10);
    for (const path of code) {
      // Имената на сървъри се срещат само в коментари като примери, никога в самия код.
      const withoutComments = read(path)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(withoutComments, path).not.toMatch(/lm.?studio|ollama|vllm|llama\.?cpp|gemma|:1234/i);
    }
  });
});

describe("тестове в браузър", () => {
  it("KOLEGA говори с фалшив модел, без ключ и без мрежа", async () => {
    const { default: playwrightConfig } = await import("../playwright.config.ts");
    const env = [playwrightConfig.webServer].flat()[0]?.env ?? {};
    expect(env.KOLEGA_MODEL_KOLEGA).toMatch(/^fake:/);
  });
});

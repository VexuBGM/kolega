import { readFileSync } from "node:fs";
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

describe("тестове в браузър", () => {
  it("KOLEGA говори с фалшив модел, без ключ и без мрежа", async () => {
    const { default: playwrightConfig } = await import("../playwright.config.ts");
    const env = [playwrightConfig.webServer].flat()[0]?.env ?? {};
    expect(env.KOLEGA_MODEL_KOLEGA).toMatch(/^fake:/);
  });
});

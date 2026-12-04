import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../playwright.config.ts";
import vitestConfig from "../vitest.config.ts";
import { REMOVED_ENV } from "./setup/isolation.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const scripts = () => JSON.parse(read("package.json")).scripts as Record<string, string>;

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name === "dist" ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe("pnpm check", () => {
  it("пуска типове, Biome, Vitest, сборка и Playwright в този ред", () => {
    const all = scripts();
    expect(all.check).toBe("pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm e2e");
    expect(all.typecheck).toContain("tsc");
    expect(all.lint).toContain("biome check");
    expect(all.test).toContain("vitest run");
    expect(all.build).toContain("build");
    expect(all.e2e).toContain("playwright test");
  });

  it("не иска ключ за AI и база отвън: средата на тестовете е изчистена", () => {
    for (const name of REMOVED_ENV) {
      expect(process.env[name]).toBeUndefined();
    }
    expect(REMOVED_ENV).toEqual(
      expect.arrayContaining(["KOLEGA_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY", "DATABASE_URL"]),
    );
  });

  it("не иска мрежа: заявка извън тази машина се отказва", async () => {
    await expect(fetch("https://example.com/")).rejects.toThrow("без мрежа");
  });

  it("тестовете в браузър тръгват без ключ и с вградена база", () => {
    const servers = [playwrightConfig.webServer].flat();
    expect(servers).toHaveLength(1);
    const env = servers[0]?.env ?? {};
    expect(env.DATABASE_URL).toBe("pglite://memory");
    expect(env.KOLEGA_ANTHROPIC_API_KEY).toBe("");
    expect(env.ANTHROPIC_API_KEY).toBe("");
  });
});

describe("pnpm dev", () => {
  it("пуска сървъра и приложението заедно", () => {
    const dev = scripts().dev ?? "";
    expect(dev).toContain("@kolega/server");
    expect(dev).toContain("@kolega/web");
    expect(dev).toContain("--parallel");
  });

  it("тестовете в браузър отварят страницата точно през pnpm dev", () => {
    const servers = [playwrightConfig.webServer].flat();
    expect(servers[0]?.command).toBe("pnpm dev");
  });

  it("тестовете в браузър изчакват сървъра и базата, не само приложението", () => {
    const servers = [playwrightConfig.webServer].flat();
    expect(servers[0]?.url).toMatch(/\/api\/health$/);
  });
});

// Собствено време в тест: поле за време, таймер на теста, смяна на настройките или число като
// последен аргумент на теста (например 500 след функцията). Число от поне минута е позволено.
const OWN_TIMEOUT = /\btimeout\s*:|setTimeout\(|\.setConfig\(/;
const NUMBER_LAST = /(?:\b(?:it|test|describe)(?:\.\w+)*\([^\n]*|^\s*\})\s*,\s*([\d_]+)\s*\)/gm;
const hasOwnTimeout = (source: string) =>
  OWN_TIMEOUT.test(source) ||
  [...source.matchAll(NUMBER_LAST)].some((m) => Number((m[1] ?? "").replaceAll("_", "")) < 60_000);

describe("времена за изчакване (поука от #49)", () => {
  const minute = 60_000;

  it("всеки проект във Vitest чака поне минута за тест и за подготовка", () => {
    const projects = vitestConfig.test?.projects ?? [];
    expect(projects.length).toBeGreaterThan(0);
    for (const project of projects) {
      const test = typeof project === "object" && "test" in project ? project.test : undefined;
      expect(test?.testTimeout, String(test?.name)).toBeGreaterThanOrEqual(minute);
      expect(test?.hookTimeout, String(test?.name)).toBeGreaterThanOrEqual(minute);
    }
  });

  it("пазачът познава собствено време, включително число накрая", () => {
    // Примерите са сглобени, за да не хване пазачът този файл.
    const sample = (...parts: string[]) => parts.join("");
    expect(hasOwnTimeout(sample('it("x", async () => {}, ', "500);"))).toBe(true);
    expect(hasOwnTimeout(sample('it("x", () => {\n  work();\n', "}, 1_", "000);"))).toBe(true);
    expect(hasOwnTimeout(sample("it.skip(", '"x", fn, ', "500)"))).toBe(true);
    expect(hasOwnTimeout(sample("{ time", "out: 500 }"))).toBe(true);
    expect(hasOwnTimeout(sample("setTime", "out(fn, 5)"))).toBe(true);
    expect(hasOwnTimeout(sample("vi.setConf", "ig({})"))).toBe(true);
    expect(hasOwnTimeout(sample('it("x", () => {}, ', "60_000);"))).toBe(false);
    expect(hasOwnTimeout("expect(x).toBe(5);")).toBe(false);
    expect(hasOwnTimeout('it("x", () => {});')).toBe(false);
  });

  it("никой тест не си слага собствено по-кратко време", () => {
    const tests = [
      ...sourceFiles("apps"),
      ...sourceFiles("packages"),
      ...sourceFiles("e2e"),
      ...sourceFiles("tests"),
    ].filter((path) => /\.(test|spec)\.tsx?$/.test(path));
    expect(tests.length).toBeGreaterThan(0);
    expect(tests).toContain(join("tests", "repo.test.ts"));
    for (const path of tests) {
      expect(hasOwnTimeout(read(path)), path).toBe(false);
    }
  });

  it("Playwright чака поне минута за тест и две за пускането на pnpm dev", () => {
    expect(playwrightConfig.timeout).toBeGreaterThanOrEqual(minute);
    expect(playwrightConfig.expect?.timeout).toBeGreaterThanOrEqual(minute / 2);
    const servers = [playwrightConfig.webServer].flat();
    expect(servers[0]?.timeout).toBeGreaterThanOrEqual(2 * minute);
  });
});

describe("GitHub Actions", () => {
  it("има workflow, който пуска pnpm check на всеки PR", () => {
    const workflow = read(".github/workflows/check.yml");
    expect(workflow).toMatch(/^on:\s*\n\s+pull_request:/m);
    expect(workflow).not.toMatch(/branches:|paths:/);
    expect(workflow).toMatch(/run: pnpm install --frozen-lockfile/);
    expect(workflow).toMatch(/run: pnpm check/);
    expect(workflow).toMatch(/node-version: 24/);
  });
});

describe("променливи на средата", () => {
  it(".env не влиза в git, а .env.example влиза", () => {
    const ignored = read(".gitignore").split("\n");
    expect(ignored).toContain(".env");
    expect(existsSync(join(root, ".env.example"))).toBe(true);
  });

  it(".env.example описва всяка променлива, която кодът чете", () => {
    const example = read(".env.example");
    const files = [...sourceFiles("apps"), ...sourceFiles("packages")].filter(
      (path) => !/\.test\.tsx?$/.test(path),
    );
    const names = new Set<string>();
    for (const path of files) {
      for (const match of read(path).matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)) {
        names.add(match[1] as string);
      }
      for (const match of read(path).matchAll(/["'`]((?:KOLEGA_|ANTHROPIC_)[A-Z0-9_]+)["'`]/g)) {
        names.add(match[1] as string);
      }
    }
    expect([...names]).toEqual(
      expect.arrayContaining(["DATABASE_URL", "PORT", "KOLEGA_ANTHROPIC_API_KEY"]),
    );
    for (const name of names) {
      expect(example, name).toMatch(new RegExp(`^#? ?${name}=`, "m"));
    }
  });
});

describe("README.md", () => {
  it("казва с 5–10 реда как се пуска и как се проверява", () => {
    const readme = read("README.md");
    const section = readme.split(/^## Пускане и проверка\s*$/m)[1]?.split(/^## /m)[0] ?? "";
    const lines = section
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("```"));
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(lines.length).toBeLessThanOrEqual(10);
    for (const command of ["pnpm install", "pnpm dev", "pnpm check", ".env.example"]) {
      expect(section).toContain(command);
    }
  });
});

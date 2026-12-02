import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import dockerConfig, { smokePort } from "../playwright.docker.config.ts";

// Тук се проверява каквото може без Docker: файловете и настройките.
// Самият образ се проверява с `pnpm docker:smoke` (docker/smoke.spec.ts) в GitHub Actions.

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

type Service = {
  image?: string;
  build?: unknown;
  restart?: string;
  depends_on?: Record<string, { condition: string }>;
  env_file?: unknown;
  environment?: Record<string, string>;
  ports?: string[];
  volumes?: string[];
  healthcheck?: { test: string[] };
};
type Compose = {
  name: string;
  services: Record<string, Service>;
  volumes: Record<string, unknown>;
};

const compose = () => parse(read("docker-compose.yml")) as Compose;
const section = (title: string) =>
  read("README.md")
    .split(new RegExp(`^## ${title}\\s*$`, "m"))[1]
    ?.split(/^## /m)[0] ?? "";

describe("docker-compose.yml", () => {
  it("има точно приложението, PostgreSQL и Docling", () => {
    const { services } = compose();
    expect(Object.keys(services).sort()).toEqual(["app", "db", "docling"]);
    // PostgreSQL с pgvector за търсенето в документите (#70).
    expect(services.db?.image).toMatch(/^pgvector\/pgvector:pg\d+/);
  });

  it("приложението вади текста от документите с Docling в отделен контейнер, без порт навън", () => {
    const { services } = compose();
    expect(services.docling?.build).toMatchObject({ context: "docker/docling" });
    expect(services.docling?.restart).toBe("unless-stopped");
    expect(services.docling?.ports).toBeUndefined();
    expect(services.app?.environment?.KOLEGA_DOCLING_URL).toBe("http://docling:5001");
    // Проверката на образа не тегли Docling.
    expect(JSON.stringify(services.docling)).toContain("KOLEGA_DOCLING_REPLICAS:-1");
    expect(read("docker/smoke.spec.ts")).toContain('KOLEGA_DOCLING_REPLICAS: "0"');
    expect(read("docker/smoke.spec.ts")).toContain('compose("build", "app")');
  });

  it("образът на Docling е официалният, с модела за OCR на кирилица свален при build", () => {
    const dockerfile = read("docker/docling/Dockerfile");
    expect(dockerfile).toContain("quay.io/docling-project/docling-serve-cpu");
    // Docling не тегли модели, докато работи, а в официалния образ няма кирилица.
    expect(dockerfile).toMatch(
      /docling-tools models download rapidocr --rapidocr-backend-lang onnxruntime:cyrillic/,
    );
    expect(read(".github/workflows/docling.yml")).toContain("docker compose build docling");
  });

  it("приложението е на един порт и само за самата машина, базата не се вижда отвън", () => {
    const { services } = compose();
    expect(services.app?.ports).toHaveLength(1);
    expect(services.app?.ports?.[0]).toMatch(/^127\.0\.0\.1:\$\{PORT:-3000\}:3000$/);
    expect(services.app?.environment?.PORT).toBe("3000");
    expect(services.db?.ports).toBeUndefined();
  });

  it("приложението чака базата да е готова и говори с нея", () => {
    const { services } = compose();
    expect(services.db?.healthcheck?.test.join(" ")).toContain("pg_isready");
    expect(services.app?.depends_on?.db?.condition).toBe("service_healthy");
    expect(services.app?.environment?.DATABASE_URL).toMatch(
      /^postgres:\/\/kolega:\$\{POSTGRES_PASSWORD:\?[^}]+\}@db:5432\/kolega$/,
    );
  });

  it("чете попълнения .env и не носи парола в себе си", () => {
    const { services } = compose();
    expect(JSON.stringify(services.app?.env_file)).toMatch(
      /^\[\{"path":"\$\{KOLEGA_ENV_FILE:-\.env\}"\}\]$/,
    );
    expect(services.db?.environment?.POSTGRES_PASSWORD).toMatch(
      /^\$\{POSTGRES_PASSWORD:\?[^}]+\}$/,
    );
    expect(read(".env.example")).toMatch(/^POSTGRES_PASSWORD=$/m);
  });

  it("базата и папката с документите са в томове с име: оцеляват при down и up", () => {
    const file = compose();
    expect(file.name).toBe("kolega");
    expect(Object.keys(file.volumes).sort()).toEqual(["db", "documents"]);
    expect(file.services.db?.volumes).toEqual(["db:/var/lib/postgresql/data"]);
    const documentsDir = file.services.app?.environment?.KOLEGA_DOCUMENTS_DIR;
    expect(documentsDir).toBeTruthy();
    expect(file.services.app?.volumes).toEqual([`documents:${documentsDir}`]);
  });

  it("приложението и базата се вдигат сами след рестарт на машината", () => {
    const { services } = compose();
    expect(services.app?.restart).toBe("unless-stopped");
    expect(services.db?.restart).toBe("unless-stopped");
  });

  it("образът може и да се събере на място, и да се изтегли за обновяване", () => {
    const { services } = compose();
    expect(services.app?.build).toBe(".");
    expect(services.app?.image).toMatch(/^\$\{KOLEGA_IMAGE:-ghcr\.io\/vexubgm\/kolega:latest\}$/);
  });
});

describe("Dockerfile", () => {
  const dockerfile = () => read("Dockerfile");

  it("събира приложението и го дава на сървъра, който го поднася на същия порт", () => {
    expect(dockerfile()).toMatch(/RUN pnpm --filter @kolega\/web build/);
    expect(dockerfile()).toMatch(/COPY --from=build \/app\/apps\/web\/dist apps\/web\/dist/);
    expect(dockerfile()).toMatch(/ENV KOLEGA_WEB_DIR=\/app\/apps\/web\/dist/);
  });

  it("носи migrations и пуска сървъра, който ги прилага", () => {
    expect(dockerfile()).toMatch(/COPY apps\/server\/drizzle apps\/server\/drizzle/);
    expect(dockerfile()).toMatch(/CMD \["node", "src\/main\.ts"\]/);
  });

  it("ползва същите Node и зависимости като pnpm check", () => {
    expect(dockerfile()).toMatch(/^FROM node:24-/m);
    expect(dockerfile().match(/pnpm install --frozen-lockfile/g)?.length).toBe(2);
  });

  it("не работи като root и папката с документите е негова", () => {
    const lines = dockerfile().split("\n");
    const user = lines.indexOf("USER node");
    const cmd = lines.findIndex((line) => line.startsWith("CMD "));
    expect(user).toBeGreaterThan(-1);
    expect(cmd).toBeGreaterThan(user);
    expect(dockerfile()).toMatch(/chown node:node \/data\/documents/);
  });

  it(".env и локалните данни не влизат в образа", () => {
    const ignored = read(".dockerignore").split("\n");
    for (const entry of [".env", ".env.*", "**/.data", ".git", "**/node_modules"]) {
      expect(ignored, entry).toContain(entry);
    }
  });
});

describe("проверка на образа в GitHub Actions", () => {
  it("pnpm docker:smoke пуска теста срещу образа, а pnpm check не иска Docker", () => {
    const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
    expect(scripts["docker:smoke"]).toBe("playwright test -c playwright.docker.config.ts");
    expect(scripts.check).not.toContain("docker");
    expect(dockerConfig.testDir).toBe("docker");
    expect(existsSync(join(root, "docker/smoke.spec.ts"))).toBe(true);
  });

  it("тестът вдига образа през docker compose с фалшивия модел и го сваля и вдига пак", () => {
    const spec = read("docker/smoke.spec.ts");
    expect(spec).toContain('compose("build", "app")');
    expect(spec).toContain('compose("up", "--detach", "--wait", "app", "db")');
    expect(spec).toContain('compose("down")');
    expect(spec).toContain("KOLEGA_MODEL_KOLEGA=fake:echo");
    expect(spec).toContain("__drizzle_migrations");
    // Собствен проект и порт: не пипа истински данни и не пречи на pnpm check.
    expect(spec).toContain('"kolega-smoke"');
    expect([3000, 3187, 4187, 5173]).not.toContain(smokePort);
  });

  it("чака достатъчно за първото събиране на образа", () => {
    expect(dockerConfig.timeout).toBeGreaterThanOrEqual(10 * 60_000);
  });

  it("workflow-ът го пуска на всеки PR", () => {
    const workflow = parse(read(".github/workflows/check.yml")) as {
      on: Record<string, unknown>;
      jobs: Record<string, { steps: { run?: string }[] }>;
    };
    expect(Object.keys(workflow.on)).toEqual(["pull_request"]);
    const runs = (workflow.jobs.docker?.steps ?? []).map((step) => step.run);
    expect(runs).toContain("pnpm install --frozen-lockfile");
    expect(runs).toContain("pnpm docker:smoke");
    // pnpm check остава отделно и без Docker.
    expect((workflow.jobs.check?.steps ?? []).map((step) => step.run)).toContain("pnpm check");
  });

  it("при сливане в main образът се публикува там, откъдето го тегли docker compose pull", () => {
    const text = read(".github/workflows/image.yml");
    const workflow = parse(text) as {
      on: { push: { branches: string[] } };
      permissions: Record<string, string>;
    };
    expect(workflow.on.push.branches).toEqual(["main"]);
    expect(workflow.permissions).toEqual({ contents: "read", packages: "write" });
    expect(text).toContain("ghcr.io/vexubgm/kolega:latest");
  });
});

describe("README.md за хостинг", () => {
  it("казва как се пуска с една команда и как се обновява", () => {
    const text = section("Пускане на сървър с Docker");
    for (const part of [
      ".env.example",
      "POSTGRES_PASSWORD",
      "docker compose up -d",
      "docker compose pull && docker compose up -d",
      "http://localhost:3000",
    ]) {
      expect(text, part).toContain(part);
    }
  });

  it("казва кои две неща са архивът и как се пазят и връщат", () => {
    const text = section("Архив");
    expect(text).toMatch(/две неща/);
    expect(text).toContain("базата");
    expect(text).toContain("папката с документите");
    // Точните команди: копие на базата и копие на документите, и обратното.
    expect(text).toContain("pg_dump");
    expect(text).toContain("docker compose cp app:/data/documents");
    expect(text).toContain("psql");
    // И кое ги трие.
    expect(text).toContain("docker compose down -v");
  });

  it("описва стъпките за Tailscale и HTTPS", () => {
    const text = section("Достъп през Tailscale и HTTPS");
    for (const part of [
      "tailscale up",
      "MagicDNS",
      "HTTPS Certificates",
      "tailscale serve --bg 3000",
      "https://",
      ".ts.net",
      "tailscale funnel",
    ]) {
      expect(text, part).toContain(part);
    }
    // Защо HTTPS: без него телефонът не инсталира приложението.
    expect(text).toMatch(/инсталира/);
    // Няма вход: достъпът е само през Tailscale.
    expect(text).toMatch(/няма вход/i);
  });
});

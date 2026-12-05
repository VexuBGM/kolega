import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPanel, panelRuntimeDir } from "./build.ts";
import { panelCatalog, panelCatalogRoutes } from "./catalog.ts";
import { samplePanelSource } from "./store.ts";

const blocksDir = join(panelRuntimeDir, "src/blocks");

/** Блоковете, както ги изнася пакетът на панела: имената на стойностите, не на типовете. */
async function exportedBlocks(): Promise<string[]> {
  const index = await readFile(join(blocksDir, "index.ts"), "utf8");
  return [...index.matchAll(/export \{([^}]*)\}/g)]
    .flatMap((match) => (match[1] ?? "").split(","))
    .map((name) => name.trim())
    .filter((name) => name !== "" && !name.startsWith("type "))
    .sort();
}

/** Компонентите във файловете с блокове (по един блок на файл с главна буква), дори неизнесени. */
async function writtenBlocks(): Promise<string[]> {
  const files = (await readdir(blocksDir)).filter((file) => /^[A-Z]\w*\.tsx$/.test(file));
  const names: string[] = [];
  for (const file of files) {
    const source = await readFile(join(blocksDir, file), "utf8");
    names.push(
      ...[...source.matchAll(/^export function (\w+)\(/gm)].map((match) => match[1] ?? ""),
    );
  }
  return names.sort();
}

/** Разделите на каталога по име на блок. */
function sections(catalog: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const part of catalog.split(/^## /m).slice(1)) {
    const name = part.slice(0, part.indexOf("\n")).trim();
    result.set(name, part);
  }
  return result;
}

describe("описанието на каталога за строителя", () => {
  it("казва на строителя за вградения тип goal, за да чете целите", async () => {
    const catalog = await panelCatalog();
    expect(catalog).toContain('useRecords({ type: "goal"');
    for (const field of ["name", "status", "deadline", "target"]) {
      expect(catalog).toContain(field);
    }
  });

  it("има раздел за всеки блок и само за тях", async () => {
    const catalog = await panelCatalog();
    const exported = await exportedBlocks();
    expect(exported).toHaveLength(9);
    expect(await writtenBlocks()).toEqual(exported);
    expect([...sections(catalog).keys()].sort()).toEqual(exported);
  });

  it("всеки блок има описание и типовете си, взети от кода", async () => {
    const catalog = sections(await panelCatalog());
    for (const name of await exportedBlocks()) {
      const section = catalog.get(name) ?? "";
      const [description] = section.split("```");
      expect(description?.replace(name, "").trim().length, name).toBeGreaterThan(20);
      expect(section, name).toContain(`export type ${name}Props = {`);

      // В Windows файловете може да са с CRLF: каталогът трябва да носи типовете и тогава.
      const source = (await readFile(join(blocksDir, `${name}.tsx`), "utf8")).replaceAll(
        "\r\n",
        "\n",
      );
      const props = /^export type \w+Props = \{[\s\S]*?^\};$/m.exec(source)?.[0];
      expect(props, name).toBeDefined();
      expect(section, name).toContain(props);
    }
  });

  it("казва как се внасят блоковете и откъде идват данните", async () => {
    const catalog = await panelCatalog();
    expect(catalog).toContain('from "@kolega/panel"');
    expect(catalog).toContain("useRecords");
  });
});

describe("примерният панел на Треньора", () => {
  it("е само от блокове: без свои таблици, графики, полета и бутони", () => {
    const source = samplePanelSource();
    for (const block of ["Progress", "NumberCard", "BarChart", "Table", "Form", "Button"]) {
      expect(source).toContain(`<${block}`);
    }
    expect(source).not.toMatch(/<(table|svg|input|select|button|form|ul)\b/);
  });
});

describe("страницата с всички блокове", () => {
  it("е събран панел с CSP без мрежа", async () => {
    const response = await panelCatalogRoutes({ buildPanel }).request("/");
    expect(response.status).toBe(200);
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox allow-scripts");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/connect-src|https?:|unsafe-eval/);
    expect(await response.text()).toMatch(/^<!doctype html>/);
  });
});

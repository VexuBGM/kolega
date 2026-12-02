import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildPanel, cspOf, panelBuildKey } from "./build.ts";
import { samplePanelSource } from "./store.ts";

const SMALL = `export default function Panel() {
  return <p>Здравей</p>;
}
`;

describe("сборка на панела", () => {
  it("събира примерния панел в един самостоятелен HTML", async () => {
    const built = await buildPanel(samplePanelSource());
    if (!built.ok) {
      throw new Error(built.error);
    }
    expect(built.html).toMatch(/^<!doctype html>/);
    // Нищо не се зарежда отвън: кодът и стилът са вътре в документа.
    expect(built.html).not.toMatch(/<script[^>]*\ssrc=/);
    expect(built.html).not.toMatch(/<link\b/);
    expect(built.html).not.toMatch(/@import/);
    expect(built.html).toContain("Нова тренировка");
    expect(built.html.match(/<\/script>/g)).toHaveLength(1);
  });

  it("HTML-ът носи CSP без мрежа и пуска само собствения си скрипт", async () => {
    const built = await buildPanel(SMALL);
    if (!built.ok) {
      throw new Error(built.error);
    }
    const csp = cspOf(built.html) ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/connect-src|https?:|\*|unsafe-eval/);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);

    const script = /<script>([\s\S]*)<\/script>/.exec(built.html)?.[1] ?? "";
    const hash = createHash("sha256").update(script).digest("base64");
    expect(csp).toContain(`script-src 'sha256-${hash}'`);
  });

  it("TSX с грешка в типовете не се събира и връща грешката като текст", async () => {
    const built = await buildPanel(`${SMALL}\nconst брой: number = "пет";\n`);
    expect(built.ok).toBe(false);
    if (!built.ok) {
      expect(built.error).toContain("panel.tsx(5,7)");
      expect(built.error).toContain("TS2322");
      expect(built.error).toContain("Type 'string' is not assignable to type 'number'");
    }
  });

  it("грешно ползване на общия вход също е грешка в типовете", async () => {
    const built = await buildPanel(
      `import { addRecord } from "@kolega/panel";\naddRecord({ fields: {} });\n${SMALL}`,
    );
    expect(built.ok).toBe(false);
    if (!built.ok) {
      expect(built.error).toContain("panel.tsx(2,");
    }
  });

  it("кодът на панела може да внася само React и общия вход", async () => {
    const built = await buildPanel(
      `// @ts-nocheck\nimport secret from "../../../.env";\nexport default function Panel() {\n  return <p>{String(secret)}</p>;\n}\n`,
    );
    expect(built.ok).toBe(false);
    if (!built.ok) {
      expect(built.error).toContain("Панелът не може да внася „../../../.env“");
    }
  });

  it("затварящ таг в кода не прекъсва скрипта в HTML-а", async () => {
    const built = await buildPanel(
      `export default function Panel() {\n  return <p>{"</script><script>alert(1)</script>"}</p>;\n}\n`,
    );
    if (!built.ok) {
      throw new Error(built.error);
    }
    expect(built.html.match(/<\/script>/g)).toHaveLength(1);
  });

  it("ключът на сборката се сменя само когато кодът се смени", async () => {
    const key = await panelBuildKey(SMALL);
    expect(await panelBuildKey(SMALL)).toBe(key);
    expect(await panelBuildKey(`${SMALL}\n`)).not.toBe(key);
  });
});

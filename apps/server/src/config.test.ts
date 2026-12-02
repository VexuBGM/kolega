import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig", () => {
  it("работи с празна среда: вградена база, порт 3000, без ключ", () => {
    const config = loadConfig({});
    expect(config.port).toBe(3000);
    expect(config.databaseUrl).toBe("pglite://.data/pglite");
    expect(config.anthropicApiKey).toBeUndefined();
  });

  it("без настройки не поднася приложението и няма папка за документи", () => {
    const config = loadConfig({});
    expect(config.webDir).toBeUndefined();
    expect(config.documentsDir).toBeUndefined();
  });

  it("чете KOLEGA_WEB_DIR и KOLEGA_DOCUMENTS_DIR", () => {
    const config = loadConfig({
      KOLEGA_WEB_DIR: "/app/apps/web/dist",
      KOLEGA_DOCUMENTS_DIR: "/data/documents",
    });
    expect(config.webDir).toBe("/app/apps/web/dist");
    expect(config.documentsDir).toBe("/data/documents");
  });

  it("чете DATABASE_URL и PORT", () => {
    const config = loadConfig({ DATABASE_URL: "postgres://u:p@db:5432/kolega", PORT: "4000" });
    expect(config.databaseUrl).toBe("postgres://u:p@db:5432/kolega");
    expect(config.port).toBe(4000);
  });

  it("отказва невалиден PORT с ясно съобщение", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow("PORT");
  });

  it("взима ключа от KOLEGA_ANTHROPIC_API_KEY, а ако го няма, от ANTHROPIC_API_KEY", () => {
    expect(
      loadConfig({ KOLEGA_ANTHROPIC_API_KEY: "first", ANTHROPIC_API_KEY: "second" })
        .anthropicApiKey,
    ).toBe("first");
    expect(loadConfig({ ANTHROPIC_API_KEY: "second" }).anthropicApiKey).toBe("second");
    expect(
      loadConfig({ KOLEGA_ANTHROPIC_API_KEY: "", ANTHROPIC_API_KEY: "second" }).anthropicApiKey,
    ).toBe("second");
    expect(
      loadConfig({ KOLEGA_ANTHROPIC_API_KEY: "", ANTHROPIC_API_KEY: "" }).anthropicApiKey,
    ).toBe(undefined);
  });
});

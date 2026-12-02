import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DOCLING_OCR_LANGUAGES, doclingExtractor, type TextExtractor } from "./extract.ts";

/**
 * Проверка срещу истинския Docling: `pnpm test:docling` (иска пуснат docling-serve,
 * по подразбиране на http://localhost:5001). В `pnpm check` се пропуска: там е фалшивият извличач.
 */
const url = process.env.KOLEGA_DOCLING_TEST_URL;
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

describe.skipIf(!url)("истинският Docling", () => {
  const extract: TextExtractor = (input) =>
    doclingExtractor({ url: url as string, ocrLanguages: DOCLING_OCR_LANGUAGES })(input);

  it("PDF на български: текстът по страници", async () => {
    const pages = await extract({
      path: fixture("plan-bg.pdf"),
      name: "plan-bg.pdf",
      format: "pdf",
    });
    expect(pages).toHaveLength(3);
    expect(pages[1]).toContain("интервали по четиристотин метра");
    expect(pages[2]).toContain("дълго бягане");
  });

  it("DOCX на български", async () => {
    const pages = await extract({
      path: fixture("byudzhet-bg.docx"),
      name: "byudzhet-bg.docx",
      format: "docx",
    });
    expect(pages.join("\n")).toContain("Бюджет за декември");
  });

  it("сканирана страница на български: текстът идва от OCR", async () => {
    const pages = await extract({
      path: fixture("skanirana-bg.pdf"),
      name: "skanirana-bg.pdf",
      format: "pdf",
    });
    expect(pages).toHaveLength(1);
    expect(pages[0]?.toLowerCase()).toMatch(/среща|сряда/);
  });
});

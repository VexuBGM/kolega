import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { doclingExtractor, fakeExtractor, missingDoclingExtractor } from "./extract.ts";
import { countPdfPages } from "./formats.ts";
import { makeTextPdf } from "./test-pdf.ts";

describe("извличане на текст", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "kolega-extract-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function file(name: string, bytes: Uint8Array | string) {
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
  }

  it("фалшивият извличач чете простия PDF по страници, на кирилица", async () => {
    const path = await file("a.pdf", makeTextPdf(["Едно", "Две (скоби)", "Три"]));
    expect(await fakeExtractor({ path, name: "a.pdf", format: "pdf" })).toEqual([
      "Едно",
      "Две (скоби)",
      "Три",
    ]);
  });

  it("брои страниците на PDF", () => {
    expect(countPdfPages(makeTextPdf(["1", "2", "3", "4", "5"]))).toBe(5);
  });

  it("без Docling TXT се чете, а PDF дава ясна грешка", async () => {
    const text = await file("a.txt", "Здравей");
    expect(await missingDoclingExtractor({ path: text, name: "a.txt", format: "txt" })).toEqual([
      "Здравей",
    ]);
    const pdf = await file("a.pdf", makeTextPdf(["x"]));
    await expect(
      missingDoclingExtractor({ path: pdf, name: "a.pdf", format: "pdf" }),
    ).rejects.toThrow("KOLEGA_DOCLING_URL");
  });

  it("Docling: пуска задача с OCR на български, чака я и реже Markdown на страници", async () => {
    const requests: { url: string; form?: FormData }[] = [];
    const replies = [
      { task_id: "t1", task_status: "pending" },
      { task_id: "t1", task_status: "success" },
      {
        status: "success",
        document: { md_content: "Първа\n\n<!-- kolega:page -->\n\nВтора" },
      },
    ];
    const fetchImpl = (async (input: string, init?: RequestInit) => {
      requests.push({ url: input, form: init?.body as FormData | undefined });
      return new Response(JSON.stringify(replies.shift()), { status: 200 });
    }) as typeof fetch;
    const extract = doclingExtractor({
      url: "http://localhost:5001/",
      ocrLanguages: ["bg", "en"],
      fetchImpl,
    });
    const path = await file("a.pdf", makeTextPdf(["x"]));

    expect(await extract({ path, name: "a.pdf", format: "pdf" })).toEqual(["Първа", "Втора"]);
    expect(requests.map((request) => request.url)).toEqual([
      "http://localhost:5001/v1/convert/file/async",
      "http://localhost:5001/v1/status/poll/t1",
      "http://localhost:5001/v1/result/t1",
    ]);
    const form = requests[0]?.form;
    expect(form?.get("do_ocr")).toBe("true");
    expect(form?.getAll("ocr_lang")).toEqual(["bg", "en"]);
    expect(form?.get("to_formats")).toBe("md");
    expect(form?.get("md_page_break_placeholder")).toBe("<!-- kolega:page -->");
    expect((form?.get("files") as File | undefined)?.name).toBe("a.pdf");
  });
});

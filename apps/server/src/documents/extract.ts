import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { mimeOf } from "./formats.ts";

/** Файлът, от който се вади текст. */
export type ExtractInput = {
  path: string;
  name: string;
  format: string;
};

/** Вади текста на документ по страници. */
export type TextExtractor = (input: ExtractInput) => Promise<string[]>;

/** TXT и MD нямат страници: целият текст е една страница. */
async function plainText(input: ExtractInput): Promise<string[]> {
  return [await readFile(input.path, "utf8")];
}

function isPlain(format: string): boolean {
  return format === "txt" || format === "md";
}

/** Обикновените текстови файлове се четат направо, всичко друго минава през `other`. */
function withPlainText(other: TextExtractor): TextExtractor {
  return (input) => (isPlain(input.format) ? plainText(input) : other(input));
}

function decodePdfString(raw: string, hex: boolean): string {
  if (hex) {
    const bytes = Buffer.from(raw, "hex");
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      let text = "";
      for (let index = 2; index + 1 < bytes.length; index += 2) {
        text += String.fromCharCode(bytes.readUInt16BE(index));
      }
      return text;
    }
    return bytes.toString("latin1");
  }
  return raw.replace(/\\([()\\])/g, "$1");
}

/**
 * Фалшивият извличач за `pnpm check` и пробите в браузър: без Docling. Чете само прости
 * PDF файлове с некомпресиран текст (каквито прави `makeTextPdf`): всеки поток с текст е
 * една страница. Други формати отказва.
 */
export const fakeExtractor: TextExtractor = withPlainText(async (input) => {
  if (input.format !== "pdf") {
    throw new Error(`Фалшивият извличач не чете ${input.format}.`);
  }
  const text = (await readFile(input.path)).toString("latin1");
  const pages: string[] = [];
  for (const stream of text.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    const body = stream[1] ?? "";
    if (!body.includes("BT")) {
      continue;
    }
    const parts = [...body.matchAll(/<([0-9A-Fa-f]*)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj/g)].map(
      (match) =>
        match[1] !== undefined
          ? decodePdfString(match[1], true)
          : decodePdfString(match[2] ?? "", false),
    );
    pages.push(parts.join("\n"));
  }
  return pages;
});

/** Без Docling документите, които не са обикновен текст, не могат да се прочетат. */
export const missingDoclingExtractor: TextExtractor = withPlainText(async () => {
  throw new Error("Docling не е настроен: сложи KOLEGA_DOCLING_URL.");
});

/** Знакът между страниците, който Docling слага в Markdown. */
const PAGE_BREAK = "<!-- kolega:page -->";
const POLL_MS = 2000;

type DoclingTask = { task_id: string; task_status: string };
type DoclingResult = {
  status: string;
  errors?: unknown[];
  document?: { md_content?: string | null };
};

/**
 * Езиците за OCR в Docling, по реда на предпочитане. OCR-ът в образа (RapidOCR) няма
 * код за български и тогава минава на EasyOCR без модел, а задачата пада. Затова
 * кирилицата е с кода за руски: същият модел за кирилица, който чете и българските букви.
 */
export const DOCLING_OCR_LANGUAGES = ["ru", "en"];

/**
 * Извличане на текста с Docling (отделен контейнер, docling-serve) с OCR за сканирани
 * страници и снимки. Задачата е асинхронна: пуска се и се чака, докато свърши.
 */
export function doclingExtractor(options: {
  url: string;
  /** Езиците за OCR по реда на предпочитане. */
  ocrLanguages: string[];
  fetchImpl?: typeof fetch;
}): TextExtractor {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.url.replace(/\/+$/, "");

  async function json<T>(response: Response): Promise<T> {
    if (!response.ok) {
      throw new Error(`Docling върна ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as T;
  }

  return withPlainText(async (input) => {
    const form = new FormData();
    const bytes = await readFile(input.path);
    form.append("files", new Blob([bytes], { type: mimeOf(input.format) }), basename(input.name));
    form.append("to_formats", "md");
    form.append("do_ocr", "true");
    form.append("image_export_mode", "placeholder");
    form.append("md_page_break_placeholder", PAGE_BREAK);
    for (const language of options.ocrLanguages) {
      form.append("ocr_lang", language);
    }
    let task = await json<DoclingTask>(
      await fetchImpl(`${base}/v1/convert/file/async`, { method: "POST", body: form }),
    );
    while (task.task_status !== "success" && task.task_status !== "failure") {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      task = await json<DoclingTask>(await fetchImpl(`${base}/v1/status/poll/${task.task_id}`));
    }
    if (task.task_status === "failure") {
      throw new Error("Docling не успя да прочете документа.");
    }
    const result = await json<DoclingResult>(await fetchImpl(`${base}/v1/result/${task.task_id}`));
    const markdown = result.document?.md_content;
    if (typeof markdown !== "string" || result.status === "failure") {
      throw new Error(`Docling не върна текст: ${JSON.stringify(result.errors ?? [])}`);
    }
    return markdown.split(PAGE_BREAK).map((page) => page.trim());
  });
}

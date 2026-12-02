import { DOCUMENT_LIMITS, type DocumentUploadError } from "@kolega/shared";

export type DocumentFormat = (typeof DOCUMENT_LIMITS.extensions)[number];

const MIME: Record<DocumentFormat, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
};

/** Форматът по разширението на името. Няма го за формат, който не се приема. */
export function formatOf(name: string): DocumentFormat | undefined {
  const extension = name.toLowerCase().split(".").at(-1) ?? "";
  return (DOCUMENT_LIMITS.extensions as readonly string[]).includes(extension)
    ? (extension as DocumentFormat)
    : undefined;
}

export function mimeOf(format: string): string {
  return MIME[format as DocumentFormat] ?? "application/octet-stream";
}

/**
 * Колко страници има PDF, без да се отваря целият: най-голямото `/Count` на дърво
 * от страници или броят обекти `/Type /Page`, кое е по-голямо. PDF със страници
 * в компресирани потоци дава 0; тогава границата се проверява след извличането.
 */
export function countPdfPages(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString("latin1");
  const pageObjects = text.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  let counted = 0;
  for (const match of text.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g)) {
    counted = Math.max(counted, Number(match[1]));
  }
  for (const match of text.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)) {
    counted = Math.max(counted, Number(match[1]));
  }
  return Math.max(pageObjects, counted);
}

/** Проверката на файла преди да се запише. Връща причината за отказ или нищо. */
export function checkUpload(name: string, bytes: Uint8Array): DocumentUploadError | undefined {
  const format = formatOf(name);
  if (!format) {
    return "format";
  }
  if (bytes.byteLength > DOCUMENT_LIMITS.maxBytes) {
    return "too-big";
  }
  if (format === "pdf" && countPdfPages(bytes) > DOCUMENT_LIMITS.maxPages) {
    return "too-many-pages";
  }
  return undefined;
}

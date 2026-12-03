import { CITATION_PATTERN } from "@kolega/shared";
import type { ReactNode } from "react";
import { t } from "@/i18n/bg";
import { viewerPath } from "@/lib/documents-api";

/**
 * Текстът на съобщение, в който маркерите `[[doc:<id>#<страница>]]` от колегата стават
 * линкове към прегледа на документа, отворен на тази страница.
 */
export function MessageText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(new RegExp(CITATION_PATTERN.source, "g"))) {
    const [marker, id = "", pageText = "1"] = match;
    const page = Number(pageText);
    parts.push(text.slice(last, match.index));
    parts.push(
      <a
        key={match.index}
        href={viewerPath(id, page)}
        aria-label={t.documents.pageLinkLabel(page)}
        data-testid="document-link"
        className="font-semibold underline underline-offset-2"
      >
        {t.documents.pageLink(page)}
      </a>,
    );
    last = match.index + marker.length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

/** Текстът на съобщение на един ред, например в прегледа на чата: маркерите стават „стр. N“. */
export function plainText(text: string): string {
  return text.replace(new RegExp(CITATION_PATTERN.source, "g"), (_marker, _id, page: string) =>
    t.documents.pageLink(Number(page)),
  );
}

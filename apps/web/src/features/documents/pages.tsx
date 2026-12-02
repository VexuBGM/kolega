import type { ReactNode } from "react";
import { DocumentViewer } from "./DocumentViewer";

/**
 * Страниците около документите по адреса: прегледът `/dokumenti/<id>?str=<страница>`,
 * на дадена страница. За друг адрес няма страница.
 */
export function documentPage(location: { pathname: string; search: string }): ReactNode | null {
  const viewer = location.pathname.match(/^\/dokumenti\/([^/]+)\/?$/);
  if (viewer?.[1]) {
    const page = Number(new URLSearchParams(location.search).get("str"));
    return (
      <DocumentViewer
        id={decodeURIComponent(viewer[1])}
        page={Number.isInteger(page) && page > 0 ? page : 1}
      />
    );
  }
  return null;
}

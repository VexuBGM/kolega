import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import type { Context, Hono } from "hono";
import { getMimeType } from "hono/utils/mime";

const NO_CACHE = "no-cache";
/** Vite слага в `assets/` файлове с име от съдържанието им: те никога не се променят. */
const FOREVER = "public, max-age=31536000, immutable";

function mimeOf(path: string): string {
  if (extname(path) === ".webmanifest") {
    return "application/manifest+json";
  }
  return getMimeType(path) ?? "application/octet-stream";
}

async function readIfFile(path: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    return new Uint8Array(await readFile(path));
  } catch {
    return undefined;
  }
}

/**
 * Поднася събраното приложение от `webDir`, за да е всичко на един порт.
 * Адрес без разширение, за който няма файл, е страница на приложението и получава `index.html`.
 * `/api` не се пипа: непознат адрес там остава 404.
 */
export function serveWeb(app: Hono, webDir: string): void {
  const root = resolve(webDir);

  const send = (c: Context, path: string, body: Uint8Array<ArrayBuffer>, cache: string) =>
    c.body(body, 200, { "content-type": mimeOf(path), "cache-control": cache });

  app.get("*", async (c) => {
    if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
      return c.notFound();
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(c.req.path);
    } catch {
      return c.notFound();
    }
    const file = resolve(join(root, pathname));
    if (file !== root && !file.startsWith(root + sep)) {
      return c.notFound();
    }

    if (file !== root) {
      const body = await readIfFile(file);
      if (body) {
        return send(c, file, body, pathname.startsWith("/assets/") ? FOREVER : NO_CACHE);
      }
      if (extname(file) !== "") {
        return c.notFound();
      }
    }

    const index = join(root, "index.html");
    const body = await readIfFile(index);
    return body ? send(c, index, body, NO_CACHE) : c.notFound();
  });
}

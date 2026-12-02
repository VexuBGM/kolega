/// <reference lib="webworker" />

/**
 * Service worker на KOLEGA. Приложението работи само онлайн (офлайн режимът е #33),
 * затова тук не се пази нищо от него. Пази се само страницата „Няма връзка“,
 * която се показва, когато приложението се отвори без мрежа.
 */
// Файлът е модул, за да важи този `self` само тук, а не за цялото приложение.
declare const self: ServiceWorkerGlobalScope;

export {};

const CACHE = "kolega-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // `reload`: взима страницата от сървъра, не от кеша на браузъра.
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== CACHE).map(caches.delete, caches)),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  // Само отварянето на страница: всичко друго (файлове, /api) минава направо през мрежата.
  if (event.request.mode !== "navigate") {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(async () => {
      const offline = await caches.match(OFFLINE_URL);
      return offline ?? Response.error();
    }),
  );
});

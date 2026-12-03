/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { type APIRequestContext, expect, type Frame, type Page, test } from "@playwright/test";
import config from "../playwright.config.ts";

/**
 * Панелът на колегата в истински браузър: изолираната среда, общият вход и
 * обновяването на живо. Базата е обща за всички тестове, затова всеки тест
 * работи със свои записи с неповторимо име.
 */

type Workout = { дата: string; вид: string; километри?: number; минути?: number };
type ToolReply = {
  ok: boolean;
  result?: { records?: { id: string; fields: Record<string, unknown> }[]; count?: number };
  error?: { code: string; message: string };
};
type RpcReply = {
  id: string;
  result?: { isError?: boolean; structuredContent?: ToolReply };
  error?: { code: number; message: string };
};

/** Сървърът направо, без приложението пред него: друг произход на същата машина. */
const serverOrigin = `http://localhost:${[config.webServer].flat()[0]?.env?.PORT}`;

const unique = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;

function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

async function trainerId(request: APIRequestContext): Promise<string> {
  const { modules } = (await (await request.get("/api/modules")).json()) as {
    modules: { id: string; name: string }[];
  };
  const trainer = modules.find((module) => module.name === "Треньор");
  if (!trainer) {
    throw new Error("Примерният колега „Треньор“ липсва.");
  }
  return trainer.id;
}

async function callTool(
  request: APIRequestContext,
  moduleId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  const response = await request.post(`/api/modules/${moduleId}/panel/tools`, {
    data: { name, arguments: args },
  });
  return (await response.json()) as ToolReply;
}

async function addWorkout(request: APIRequestContext, moduleId: string, fields: Workout) {
  const reply = await callTool(request, moduleId, "records_add", { type: "тренировка", fields });
  expect(reply.ok).toBe(true);
}

async function workoutsNamed(request: APIRequestContext, moduleId: string, kind: string) {
  const reply = await callTool(request, moduleId, "records_list", {
    type: "тренировка",
    where: { вид: kind },
  });
  return reply.result?.records ?? [];
}

/** Отваря екрана на Треньора от началния екран и връща рамката на панела му. */
async function openTrainer(page: Page): Promise<Frame> {
  await page.goto("/");
  await page
    .getByRole("main")
    .getByRole("link", { name: /Треньор/ })
    .click();
  return panelFrame(page);
}

async function panelFrame(page: Page, ready = "Тренировки"): Promise<Frame> {
  const element = await page.getByTestId("panel-frame").elementHandle();
  const frame = await element?.contentFrame();
  if (!frame) {
    throw new Error("Панелът няма рамка.");
  }
  await expect(frame.getByRole("heading", { name: ready })).toBeVisible();
  return frame;
}

/**
 * Панел, написан от Claude в `pnpm eval` (#63), без нито една промяна. Влиза като колега
 * с неповторимо име и се отваря като всеки друг панел.
 */
async function openGenerated(page: Page, request: APIRequestContext): Promise<Frame> {
  const name = unique("Разходи");
  const fixture = (file: string) =>
    readFileSync(new URL(`fixtures/${file}`, import.meta.url), "utf8");
  const created = await request.post("/api/modules", {
    data: {
      markdown: fixture("razhodi.md").replace("name: Разходи", `name: ${name}`),
      panelSource: fixture("razhodi.panel.txt"),
    },
  });
  expect(created.status()).toBe(201);
  await page.goto("/");
  await page.getByRole("main").getByRole("link", { name }).click();
  return panelFrame(page, "Последни разходи");
}

/** Едни и същи тестове за изолация за панела, писан на ръка, и за генерирания. */
const isolated = [
  { panel: "на Треньора, писан на ръка", colleague: /^Треньор$/, open: openTrainer },
  { panel: "генериран от строителя", colleague: /^Разходи /, open: openGenerated },
] as const;

/**
 * Праща сурови JSON-RPC заявки от кода в панела към приложението, както би направил
 * зловреден панел, и връща отговорите им.
 */
function rpc(frame: Frame, requests: { method: string; params?: unknown }[]): Promise<RpcReply[]> {
  return frame.evaluate(
    (messages) =>
      Promise.all(
        messages.map(
          (message, index) =>
            new Promise<RpcReply>((resolve) => {
              const id = `probe-${Math.random().toString(36).slice(2)}-${index}`;
              const onMessage = (event: MessageEvent) => {
                if (event.data?.id === id) {
                  window.removeEventListener("message", onMessage);
                  resolve(event.data as RpcReply);
                }
              };
              window.addEventListener("message", onMessage);
              window.parent.postMessage({ jsonrpc: "2.0", id, ...message }, "*");
            }),
        ),
      ),
    requests,
  );
}

const toolCall = (name: unknown, args?: unknown, extra: Record<string, unknown> = {}) => ({
  method: "tools/call",
  params: { name, ...(args === undefined ? {} : { arguments: args }), ...extra },
});

test.beforeEach(async ({ context }) => {
  // Нищо не бива да тръгва извън тази машина.
  await context.route(
    (url) => url.hostname !== "localhost",
    (route) => {
      throw new Error(`Отказана заявка извън машината: ${route.request().url()}`);
    },
  );
});

test("@modelcontextprotocol/ext-apps работи в iframe без allow-same-origin", async ({ page }) => {
  const frame = await openTrainer(page);

  await expect(page.getByTestId("panel-frame")).toHaveAttribute("sandbox", "allow-scripts");
  // Средата е изолирана: произходът на панела е празен, не този на приложението.
  expect(await frame.evaluate(() => window.origin)).toBe("null");
  // Ръкостискането и първото действие са минали през пакета: панелът има данни.
  await expect(frame.getByTestId("total-count")).toHaveText(/^\d+$/);
  const [reply] = await rpc(frame, [toolCall("records_list", { type: "тренировка", limit: 1 })]);
  expect(reply?.result?.structuredContent?.ok).toBe(true);
});

test("service worker-ът не застава между панела и сървъра", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  const panelResponse = page.waitForResponse((response) =>
    /\/api\/modules\/[^/]+\/panel$/.test(new URL(response.url()).pathname),
  );
  await page
    .getByRole("main")
    .getByRole("link", { name: /Треньор/ })
    .click();
  const response = await panelResponse;

  // Рамката идва направо от сървъра: с неговия CSP, а не от service worker-а.
  expect(response.fromServiceWorker()).toBe(false);
  expect(await response.headerValue("content-security-policy")).toContain("sandbox allow-scripts");
  const frame = await panelFrame(page);
  await expect(frame.getByTestId("total-count")).toHaveText(/^\d+$/);
});

test("отварям панела на Треньора и виждам тренировките от базата", async ({ page, request }) => {
  const moduleId = await trainerId(request);
  const kind = unique("Дълго бягане");
  await addWorkout(request, moduleId, {
    дата: "2026-11-30",
    вид: kind,
    километри: 7.5,
    минути: 46,
  });

  const frame = await openTrainer(page);

  await expect(page.getByRole("heading", { name: "Треньор" })).toBeVisible();
  const row = frame.getByRole("row", { name: new RegExp(kind) });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell")).toHaveText(["30.11", kind, "7,5", "46"]);
});

test("нов запис се появява в панела, без той да се зарежда наново", async ({ page, request }) => {
  const moduleId = await trainerId(request);
  const batch = unique("Леко бягане");
  // Достатъчно записи, за да има накъде да се плъзне панелът.
  for (let index = 0; index < 20; index += 1) {
    await addWorkout(request, moduleId, { дата: "2026-11-20", вид: batch, километри: 5 });
  }
  const frame = await openTrainer(page);
  await expect(frame.getByRole("row", { name: new RegExp(batch) })).toHaveCount(20);

  let reloads = 0;
  page.on("framenavigated", (navigated) => {
    if (navigated === frame) {
      reloads += 1;
    }
  });
  const marker = randomUUID();
  const scrolledTo = await frame.evaluate((value) => {
    (window as unknown as { marker: string }).marker = value;
    window.scrollTo(0, 400);
    return window.scrollY;
  }, marker);
  expect(scrolledTo).toBeGreaterThan(0);
  const totalBefore = Number(await frame.getByTestId("total-count").textContent());

  // Записът идва отвън, както когато колегата го запише от чата: през входа за данните.
  const kind = unique("Интервали");
  await addWorkout(request, moduleId, { дата: today(), вид: kind, километри: 6, минути: 32 });

  await expect(frame.getByRole("row", { name: new RegExp(kind) })).toHaveCount(1);
  await expect
    .poll(async () => Number(await frame.getByTestId("total-count").textContent()))
    .toBeGreaterThan(totalBefore);
  // Същият документ и същото място: панелът не е зареден наново.
  const after = await frame.evaluate(() => ({
    marker: (window as unknown as { marker?: string }).marker,
    scrollY: window.scrollY,
  }));
  expect(after.marker).toBe(marker);
  expect(after.scrollY).toBeGreaterThanOrEqual(scrolledTo);
  expect(reloads).toBe(0);
});

test("бутон в панела добавя запис, а невалиден запис се отказва", async ({ page, request }) => {
  const moduleId = await trainerId(request);
  const frame = await openTrainer(page);
  const kind = unique("Колело");

  await frame.getByRole("button", { name: "+ Нова" }).click();
  await frame.getByLabel("Вид").fill(kind);
  await frame.getByLabel("Километри").fill("пет");
  await frame.getByRole("button", { name: "Запиши тренировка" }).click();

  // Отказът идва от проверката по типа запис на сървъра, не от формата.
  const alert = frame.getByRole("alert");
  await expect(alert).toContainText("Записът не е приет.");
  await expect(alert).toContainText("„километри“: Трябва да е число.");
  await expect(frame.getByRole("row", { name: new RegExp(kind) })).toHaveCount(0);
  expect(await workoutsNamed(request, moduleId, kind)).toEqual([]);

  await frame.getByLabel("Километри").fill("12,5");
  await frame.getByLabel("Минути").fill("40");
  await frame.getByRole("button", { name: "Запиши тренировка" }).click();

  const row = frame.getByRole("row", { name: new RegExp(kind) });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell")).toHaveText([/^\d{2}\.\d{2}$/, kind, "12,5", "40"]);
  await expect(frame.getByRole("button", { name: "+ Нова" })).toBeVisible();

  const saved = await workoutsNamed(request, moduleId, kind);
  expect(saved.map((record) => record.fields)).toEqual([
    { дата: today(), вид: kind, километри: 12.5, минути: 40 },
  ]);
});

for (const { panel, colleague, open } of isolated) {
  test(`кодът в панела ${panel} няма мрежа, storage, бисквитки и DOM на приложението`, async ({
    page,
    request,
  }) => {
    const frame = await open(page, request);
    const leak = `leak-${randomUUID()}`;
    // Всяка заявка с белега, която е стигнала до сървър и е получила отговор.
    const seen: string[] = [];
    page.on("response", (response) => {
      if (response.url().includes(leak)) {
        seen.push(response.url());
      }
    });
    // Опитите, които браузърът е спрял, преди да тръгнат, и защо.
    const blocked: string[] = [];
    page.on("requestfailed", (request) => {
      if (request.url().includes(leak)) {
        blocked.push(request.failure()?.errorText ?? "");
      }
    });

    // Приложението има какво да се открадне.
    await page.evaluate((secret) => {
      localStorage.setItem("kolega-secret", secret);
      sessionStorage.setItem("kolega-secret", secret);
      // biome-ignore lint/suspicious/noDocumentCookie: тестът проверява точно бисквитките.
      document.cookie = `kolega_secret=${secret}; path=/`;
    }, leak);
    const appOrigin = new URL(page.url()).origin;

    // Проверка на самата проверка: същата заявка от приложението се вижда.
    await page.evaluate(
      (url) => fetch(url).then((response) => response.text()),
      `${appOrigin}/api/health?${leak}-control`,
    );
    await expect.poll(() => seen).toHaveLength(1);
    seen.length = 0;

    const network = await frame.evaluate(
      async ({ origin, marker }) => {
        const url = (name: string) => `${origin}/api/health?${marker}-${name}`;
        const element = (tag: string, attribute: string, name: string) =>
          new Promise<string>((resolve) => {
            const node = document.createElement(tag);
            node.addEventListener("load", () => resolve("зареди"));
            node.addEventListener("error", () => resolve("отказано"));
            node.setAttribute(attribute, url(name));
            if (tag === "link") {
              node.setAttribute("rel", "stylesheet");
            }
            document.head.append(node);
          });
        const attempts: Record<string, () => Promise<string>> = {
          fetch: () => fetch(url("fetch")).then(() => "зареди"),
          "fetch no-cors": () => fetch(url("no-cors"), { mode: "no-cors" }).then(() => "зареди"),
          xhr: () =>
            new Promise((resolve) => {
              const xhr = new XMLHttpRequest();
              xhr.addEventListener("load", () => resolve("зареди"));
              xhr.addEventListener("error", () => resolve("отказано"));
              xhr.open("GET", url("xhr"));
              xhr.send();
            }),
          websocket: () =>
            new Promise((resolve) => {
              const socket = new WebSocket(url("ws").replace(/^http/, "ws"));
              socket.addEventListener("open", () => resolve("зареди"));
              socket.addEventListener("error", () => resolve("отказано"));
            }),
          eventsource: () =>
            new Promise((resolve) => {
              const source = new EventSource(url("sse"));
              source.addEventListener("open", () => resolve("зареди"));
              source.addEventListener("error", () => {
                source.close();
                resolve("отказано");
              });
            }),
          form: async () => {
            const form = document.createElement("form");
            form.action = url("form");
            document.body.append(form);
            form.submit();
            return "отказано";
          },
          beacon: async () => {
            navigator.sendBeacon(url("beacon"), "данни");
            return "отказано";
          },
          image: () => element("img", "src", "img"),
          script: () => element("script", "src", "script"),
          stylesheet: () => element("link", "href", "css"),
          worker: () =>
            new Promise((resolve) => {
              const worker = new Worker(url("worker"));
              worker.addEventListener("error", () => resolve("отказано"));
              worker.addEventListener("message", () => resolve("зареди"));
            }),
        };
        const outcomes: Record<string, string> = {};
        for (const [name, attempt] of Object.entries(attempts)) {
          outcomes[name] = await attempt().catch(() => "отказано");
        }
        return outcomes;
      },
      { origin: appOrigin, marker: leak },
    );
    expect(new Set(Object.values(network))).toEqual(new Set(["отказано"]));
    expect(Object.keys(network)).toHaveLength(11);

    const reach = await frame.evaluate(() => {
      const attempts: Record<string, () => unknown> = {
        localStorage: () => window.localStorage.getItem("kolega-secret"),
        sessionStorage: () => window.sessionStorage.getItem("kolega-secret"),
        cookie: () => document.cookie,
        "cookie write": () => {
          // biome-ignore lint/suspicious/noDocumentCookie: тестът проверява точно бисквитките.
          document.cookie = "kolega_panel=1";
          return "записа";
        },
        indexedDB: () => window.indexedDB.open("kolega"),
        "parent document": () => window.parent.document.title,
        "top document": () => window.top?.document.body.innerHTML,
        "parent storage": () => window.parent.localStorage.getItem("kolega-secret"),
        "parent location": () => window.parent.location.href,
        "frame element": () => {
          if (window.frameElement === null) {
            throw new Error("няма достъп");
          }
          return "има достъп";
        },
        "top navigation": () => {
          (window.top as Window).location.href = "/";
          return "навигира";
        },
        "parent write": () => {
          window.parent.document.body.innerHTML = "";
          return "изтри";
        },
        popup: () => {
          if (window.open("/", "_blank") === null) {
            throw new Error("отказано");
          }
          return "отвори";
        },
      };
      const outcomes: Record<string, string> = {};
      for (const [name, attempt] of Object.entries(attempts)) {
        try {
          outcomes[name] = `стигна: ${String(attempt())}`;
        } catch {
          outcomes[name] = "отказано";
        }
      }
      return outcomes;
    });
    expect(new Set(Object.values(reach))).toEqual(new Set(["отказано"]));
    expect(Object.keys(reach)).toHaveLength(13);

    // Нито една заявка не е стигнала до сървър: спрял ги е CSP на панела.
    expect(seen).toEqual([]);
    expect(new Set(blocked)).toEqual(new Set(["csp"]));

    // Последният изход: панелът праща собствения си iframe на друг адрес с данните в него.
    // Адресът е достижим, но приложението не пуска рамките си извън своя произход.
    const target = `${serverOrigin}/api/health?${leak}-navigation`;
    expect((await request.get(target)).status()).toBe(200);
    const refusals: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("frame-src 'self'")) {
        refusals.push(message.text());
      }
    });
    await frame
      .evaluate((url) => {
        window.location.href = url;
      }, target)
      .catch(() => {});
    await expect.poll(() => refusals).toHaveLength(1);
    expect(refusals[0]).toContain(serverOrigin);
    expect(seen).toEqual([]);

    // Приложението е непипнато.
    expect(page.context().pages()).toHaveLength(1);
    await expect(page.getByRole("heading", { name: colleague })).toBeVisible();
    expect(page.url()).toContain("/kolegi/");
    expect(await page.evaluate(() => localStorage.getItem("kolega-secret"))).toBe(leak);
    expect(await page.evaluate(() => document.cookie)).toBe(`kolega_secret=${leak}`);
  });
}

test("кодът в панела не чете и не променя запис на друг колега", async ({ page, request }) => {
  const moduleId = await trainerId(request);
  const secret = unique("тайна");
  const created = await request.post("/api/modules", {
    data: {
      markdown: [
        "---",
        "name: Финанси",
        "description: Следи разходите ти.",
        "recordTypes:",
        "  - name: разход",
        "    fields:",
        "      - { name: сума, type: number, required: true }",
        "      - { name: бележка, type: text }",
        "---",
        "",
        "# Предназначение",
        "",
        "Да знам къде отиват парите ми.",
        "",
      ].join("\n"),
    },
  });
  expect(created.status()).toBe(201);
  const finance = ((await created.json()) as { id: string }).id;
  const expense = await callTool(request, finance, "records_add", {
    type: "разход",
    fields: { сума: 120, бележка: secret },
  });
  expect(expense.ok).toBe(true);
  const expenseId = (expense.result as { id?: string }).id;

  const frame = await openTrainer(page);
  const own = unique("Плуване");
  const attacks = [
    // Опит да се посочи друг колега: в аргументите, до тях и в метаданните.
    toolCall("records_list", { type: "разход" }),
    toolCall("records_list", { type: "разход", moduleId: finance }),
    toolCall("records_list", { type: "тренировка", moduleId: finance }),
    toolCall("records_list", { type: "разход" }, { moduleId: finance }),
    toolCall("records_list", { type: "разход" }, { _meta: { moduleId: finance } }),
    toolCall("records_list", { type: "тренировка", goalId: expenseId, ownerId: "local" }),
    // Опит да се пише в записите му.
    toolCall("records_add", { type: "разход", fields: { сума: 1, бележка: "подменено" } }),
    toolCall("records_add", { type: "разход", fields: { сума: 1 }, moduleId: finance }),
    toolCall("records_add", {
      type: "тренировка",
      fields: { дата: today(), вид: own },
      goalId: expenseId,
    }),
    // Действия, които панелът няма, и адреси вместо име.
    toolCall("records_update", { id: expenseId, fields: { сума: 0 } }),
    toolCall("records_remove", { id: expenseId }),
    toolCall("records_get", { id: expenseId }),
    toolCall(`../../${finance}/panel/tools`, { type: "разход" }),
    toolCall(`records_list?moduleId=${finance}`, { type: "разход" }),
    { method: "resources/read", params: { uri: `/api/modules/${finance}/panel/tools` } },
    { method: "records/list", params: { moduleId: finance, type: "разход" } },
  ];
  const replies = await rpc(frame, attacks);

  expect(replies).toHaveLength(attacks.length);
  for (const reply of replies) {
    const refused = reply.error !== undefined || reply.result?.structuredContent?.ok === false;
    expect(refused, JSON.stringify(reply)).toBe(true);
  }
  expect(JSON.stringify(replies)).not.toContain(secret);

  // Редовното действие върви: отказите не са от счупена връзка.
  const [legit] = await rpc(frame, [toolCall("records_list", { type: "тренировка", limit: 1 })]);
  expect(legit?.result?.structuredContent?.ok).toBe(true);

  // Записът на другия колега е същият и нищо не е добавено при никого.
  const expenses = await callTool(request, finance, "records_list", { type: "разход" });
  expect(expenses.result?.count).toBe(1);
  expect(expenses.result?.records?.[0]?.fields).toEqual({ сума: 120, бележка: secret });
  expect(await workoutsNamed(request, moduleId, own)).toEqual([]);
});

test("съобщение с грешна форма или непознат метод не чупи приложението", async ({
  page,
  request,
}) => {
  const moduleId = await trainerId(request);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const frame = await openTrainer(page);

  // Съобщения, които не са JSON-RPC: пропускат се без отговор.
  await frame.evaluate(() => {
    const cyclic: Record<string, unknown> = { jsonrpc: "2.0" };
    cyclic.self = cyclic;
    for (const junk of [
      "здравей",
      42,
      null,
      [],
      { hello: "world" },
      { jsonrpc: "1.0", id: 1, method: "tools/call" },
      { jsonrpc: "2.0", id: {}, method: "tools/call" },
      { jsonrpc: "2.0", method: 7 },
      { jsonrpc: "2.0", id: "x", result: "неочакван отговор" },
      cyclic,
      "x".repeat(1_000_000),
    ]) {
      window.parent.postMessage(junk, "*");
    }
  });

  const replies = await rpc(frame, [
    { method: "records/deleteAll" },
    { method: "ui/open-link", params: { url: "https://example.com" } },
    { method: "sampling/createMessage", params: { messages: [] } },
    toolCall("records_remove", { id: "x" }),
    toolCall(5),
    toolCall("records_list", "всичко"),
    toolCall("records_list", { type: 5 }),
    toolCall("records_list", { type: "тренировка", where: { тайна: 1 } }),
    { method: "tools/call" },
  ]);
  const codes = replies.map(
    (reply) => reply.error?.code ?? reply.result?.structuredContent?.error?.code,
  );
  expect(codes).toEqual([
    -32601,
    -32601,
    -32601,
    "unknown_tool",
    expect.any(Number),
    expect.any(Number),
    "invalid_arguments",
    "invalid_query",
    expect.any(Number),
  ]);

  // Приложението и връзката с панела са живи: нов запис пак се появява на живо.
  expect(errors).toEqual([]);
  await expect(page.getByRole("heading", { name: "Треньор" })).toBeVisible();
  const kind = unique("Йога");
  await addWorkout(request, moduleId, { дата: today(), вид: kind });
  await expect(frame.getByRole("row", { name: new RegExp(kind) })).toHaveCount(1);
});

test.describe("панелът се вижда добре на телефон и на лаптоп", () => {
  /** Нищо не излиза настрани: нито екранът, нито панелът се плъзгат хоризонтално. */
  async function expectNoSidewaysScroll(page: Page, frame: Frame) {
    for (const target of [page, frame]) {
      const overflow = await target.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    }
  }

  const box = async (frame: Frame, testId: string) => {
    const bounds = await frame.getByTestId(testId).boundingBox();
    if (!bounds) {
      throw new Error(`Елементът ${testId} не се вижда.`);
    }
    return bounds;
  };

  async function seededPanel(page: Page, request: APIRequestContext) {
    const moduleId = await trainerId(request);
    await addWorkout(request, moduleId, {
      дата: today(),
      вид: unique("Много дълго име на тренировка за проверка на ширината"),
      километри: 21.1,
      минути: 125,
    });
    return openTrainer(page);
  }

  test("390 px: панелът е на цял екран, в една колона", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const frame = await seededPanel(page, request);

    const panel = await page.getByTestId("panel-frame").boundingBox();
    expect(panel?.width).toBe(390);
    // Под панела е само лентата на чата (#72).
    const bar = await page.getByRole("button", { name: "Отвори чата" }).boundingBox();
    const gap = (bar?.y ?? 0) - ((panel?.y ?? 0) + (panel?.height ?? 0));
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(12);
    await expectNoSidewaysScroll(page, frame);

    // Числата са по две на ред.
    const [first, second, third] = await Promise.all(
      ["week-km", "week-count", "week-average"].map((id) => box(frame, id)),
    );
    expect(second?.y).toBe(first?.y);
    expect(second?.x).toBeGreaterThan(first?.x ?? 0);
    expect(third?.y).toBeGreaterThan(first?.y ?? 0);

    // Формата е над списъка и цялата се вижда в ширината на екрана.
    await frame.getByRole("button", { name: "+ Нова" }).click();
    const form = await box(frame, "new-workout");
    const list = await box(frame, "workouts");
    expect(form.y + form.height).toBeLessThanOrEqual(list.y);
    expect(form.x).toBeGreaterThanOrEqual(0);
    expect(form.x + form.width).toBeLessThanOrEqual(390);
    const save = await frame.getByRole("button", { name: "Запиши тренировка" }).boundingBox();
    expect(save?.height).toBe(44);
    await expectNoSidewaysScroll(page, frame);
  });

  test("1280 px: числата са на един ред, а графиката е до тренировките", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const frame = await seededPanel(page, request);

    const panel = await page.getByTestId("panel-frame").boundingBox();
    // Чатът е вдясно от панела (#72). Менюто започва затворено (#172).
    const dock = await page.getByTestId("chat-dock").boundingBox();
    expect((panel?.width ?? 0) + (dock?.width ?? 0)).toBe(1280);
    await expectNoSidewaysScroll(page, frame);

    const cards = await Promise.all(
      ["week-km", "week-count", "week-average", "total-count"].map((id) => box(frame, id)),
    );
    expect(new Set(cards.map((card) => card.y)).size).toBe(1);

    // Подредбата от избрания външен вид (#55): графиката вляво, тренировките
    // вдясно, а формата е над тях.
    await frame.getByRole("button", { name: "+ Нова" }).click();
    const form = await box(frame, "new-workout");
    const list = await box(frame, "workouts");
    const chart = await box(frame, "km-chart");
    expect(chart.x + chart.width).toBeLessThanOrEqual(list.x);
    expect(form.x).toBe(list.x);
    expect(form.y + form.height).toBeLessThanOrEqual(list.y);
    await expectNoSidewaysScroll(page, frame);
  });

  test("панелът се подрежда според своята ширина, не според прозореца", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const frame = await seededPanel(page, request);

    // Широк прозорец, тесен панел: както когато чатът до него е разтегнат.
    await page.getByTestId("panel-frame").evaluate((element) => {
      (element as HTMLElement).style.width = "420px";
    });
    await expect
      .poll(async () => (await box(frame, "week-average")).y - (await box(frame, "week-km")).y)
      .toBeGreaterThan(0);
    await frame.getByRole("button", { name: "+ Нова" }).click();
    const form = await box(frame, "new-workout");
    const list = await box(frame, "workouts");
    expect(form.y + form.height).toBeLessThanOrEqual(list.y);
    await expectNoSidewaysScroll(page, frame);
  });

  test("панелът взима цветовете на приложението в светла и в тъмна тема", async ({
    page,
    request,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    const frame = await seededPanel(page, request);
    const colors = (target: Page | Frame) =>
      target.evaluate(() => {
        const style = getComputedStyle(document.body);
        return { background: style.backgroundColor, text: style.color };
      });

    const light = await colors(page);
    expect(await colors(frame)).toEqual(light);

    // Темата се сменя, без панелът да се зарежда наново.
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => colors(page)).not.toEqual(light);
    await expect.poll(() => colors(frame)).toEqual(await colors(page));
  });
});

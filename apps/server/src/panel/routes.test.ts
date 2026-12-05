import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModuleDetails, ModuleSummary, ModulesResponse } from "@kolega/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { titlesIdle } from "../chat/titles.ts";
import { loadConfig } from "../config.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { ensureSampleModule, loadModuleSpec, sampleSpecMarkdown } from "../modules/store.ts";
import { startServer } from "../server.ts";
import { buildPanel, type PanelBuilder } from "./build.ts";
import { ensureSamplePanel, samplePanelSource, setPanelSource } from "./store.ts";

const FINANCE = `---
name: Финанси
description: Следи разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: сума, type: number, required: true }
---

# Предназначение

Да знам къде отиват парите ми.
`;

/** Сборка за тестовете, които не проверяват самата сборка: бърза и брои извикванията. */
function countingBuilder(build: PanelBuilder = async (source) => ({ ok: true, html: source })) {
  const counted = Object.assign(
    async (source: string) => {
      counted.calls += 1;
      return build(source);
    },
    { calls: 0 },
  );
  return counted;
}

const neverBuild: PanelBuilder = async () => {
  throw new Error("Панелът не биваше да се събира наново.");
};

let database: Database;

beforeAll(async () => {
  database = await openDatabase("pglite://memory");
  await migrateDatabase(database);
});

afterAll(async () => {
  // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
  await titlesIdle();
  await database.close();
});

async function newModule(options: { markdown?: string; panelSource?: string } = {}) {
  const { moduleId } = await loadModuleSpec(database.db, {
    ownerId: LOCAL_OWNER,
    markdown: options.markdown ?? sampleSpecMarkdown(),
  });
  const scope = { ownerId: LOCAL_OWNER, moduleId };
  if (options.panelSource !== undefined) {
    await setPanelSource(database.db, scope, options.panelSource);
  }
  return scope;
}

describe("колегите", () => {
  it("GET /api/modules връща колегите с име и описание", async () => {
    const scope = await newModule();
    const response = await createApp({ db: database.db }).request("/api/modules");
    expect(response.status).toBe(200);
    const { modules } = (await response.json()) as ModulesResponse;
    expect(modules).toContainEqual({
      id: scope.moduleId,
      name: "Треньор",
      description: "Следи тренировките ти и ти помага да стигнеш целите си.",
    });
  });

  it("POST /api/modules зарежда колега от спецификация с код на панела", async () => {
    const app = createApp({ db: database.db, buildPanel: countingBuilder() });
    const created = await app.request("/api/modules", {
      method: "POST",
      body: JSON.stringify({ markdown: FINANCE, panelSource: "код" }),
    });
    expect(created.status).toBe(201);
    const summary = (await created.json()) as ModuleSummary;
    expect(summary).toMatchObject({ name: "Финанси", description: "Следи разходите ти." });

    const details = await app.request(`/api/modules/${summary.id}`);
    expect(((await details.json()) as ModuleDetails).panel.status).toBe("ready");
  });

  it("POST /api/modules отказва невалидна спецификация с грешката като текст", async () => {
    const app = createApp({ db: database.db });
    const response = await app.request("/api/modules", {
      method: "POST",
      body: JSON.stringify({ markdown: "без структурирана част" }),
    });
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toContain("Спецификацията");

    const malformed = await app.request("/api/modules", { method: "POST", body: "{" });
    expect(malformed.status).toBe(400);
  });

  it("непознат колега е 404", async () => {
    const app = createApp({ db: database.db, buildPanel: neverBuild });
    expect((await app.request("/api/modules/няма-такъв")).status).toBe(404);
    expect((await app.request("/api/modules/няма-такъв/panel")).status).toBe(404);
    expect((await app.request("/api/modules/няма-такъв/events")).status).toBe(404);
  });
});

describe("панелът на колегата", () => {
  it("колега без код на панела няма панел", async () => {
    const scope = await newModule();
    const app = createApp({ db: database.db, buildPanel: neverBuild });

    const details = (await (
      await app.request(`/api/modules/${scope.moduleId}`)
    ).json()) as ModuleDetails;
    expect(details.panel).toEqual({ status: "none" });
    expect((await app.request(`/api/modules/${scope.moduleId}/panel`)).status).toBe(404);
  });

  it("панелът идва като HTML в изолирана среда без мрежа", async () => {
    const scope = await newModule({ panelSource: samplePanelSource() });
    const app = createApp({ db: database.db });

    const response = await app.request(`/api/modules/${scope.moduleId}/panel`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");

    // CSP върви и като header: важи дори ако адресът се отвори извън iframe-а.
    const csp = response.headers.get("content-security-policy") ?? "";
    const directives = csp.split(";").map((directive) => directive.trim());
    expect(directives).toContain("sandbox allow-scripts");
    expect(directives).toContain("default-src 'none'");
    expect(directives).toContain("frame-ancestors 'self'");
    expect(csp).not.toMatch(/allow-same-origin|connect-src|https?:/);

    const html = await response.text();
    expect(html).toContain('<meta http-equiv="Content-Security-Policy"');
    expect(html).toContain("Нова тренировка");
  });

  it("събира се веднъж и после идва от базата", async () => {
    const scope = await newModule({ panelSource: "код на панела" });
    const builder = countingBuilder();
    const app = createApp({ db: database.db, buildPanel: builder });

    const details = (await (
      await app.request(`/api/modules/${scope.moduleId}`)
    ).json()) as ModuleDetails;
    expect(details.panel.status).toBe("ready");
    const first = await (await app.request(`/api/modules/${scope.moduleId}/panel`)).text();
    const second = await (await app.request(`/api/modules/${scope.moduleId}/panel`)).text();

    expect(first).toBe("код на панела");
    expect(second).toBe(first);
    expect(builder.calls).toBe(1);
  });

  it("две отваряния наведнъж не събират два пъти", async () => {
    const scope = await newModule({ panelSource: "код" });
    const builder = countingBuilder();
    const app = createApp({ db: database.db, buildPanel: builder });

    const responses = await Promise.all(
      [1, 2, 3].map(() => app.request(`/api/modules/${scope.moduleId}/panel`)),
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(builder.calls).toBe(1);
  });

  it("при промяна на кода се събира наново и ключът се сменя", async () => {
    const scope = await newModule({ panelSource: "първи код" });
    const builder = countingBuilder();
    const app = createApp({ db: database.db, buildPanel: builder });
    const keyOf = async () => {
      const details = (await (
        await app.request(`/api/modules/${scope.moduleId}`)
      ).json()) as ModuleDetails;
      return details.panel.status === "ready" ? details.panel.key : undefined;
    };

    const firstKey = await keyOf();
    expect(await keyOf()).toBe(firstKey);
    expect(builder.calls).toBe(1);

    await setPanelSource(database.db, scope, "втори код");
    const secondKey = await keyOf();
    expect(secondKey).toBeDefined();
    expect(secondKey).not.toBe(firstKey);
    expect(await (await app.request(`/api/modules/${scope.moduleId}/panel`)).text()).toBe(
      "втори код",
    );
    expect(builder.calls).toBe(2);
  });

  it("TSX с грешка в типовете не се събира и връща грешката като текст", async () => {
    const scope = await newModule({
      panelSource: `export default function Panel() {\n  const брой: number = "пет";\n  return <p>{брой}</p>;\n}\n`,
    });
    const builder = countingBuilder(buildPanel);
    const app = createApp({ db: database.db, buildPanel: builder });

    const panel = await app.request(`/api/modules/${scope.moduleId}/panel`);
    expect(panel.status).toBe(422);
    expect(panel.headers.get("content-type")).toContain("text/plain");
    const message = await panel.text();
    expect(message).toContain("panel.tsx(2,9): error TS2322");
    expect(message).not.toContain("<html");

    const details = (await (
      await app.request(`/api/modules/${scope.moduleId}`)
    ).json()) as ModuleDetails;
    expect(details.panel).toEqual({ status: "error", message });
    // Грешката също се помни: същият код не се проверява при всяко отваряне.
    expect(builder.calls).toBe(1);
  });

  it("примерният модул получава панела си, а при сменен файл получава новия код", async () => {
    const sample = await ensureSampleModule(database.db, LOCAL_OWNER);
    const scope = { ownerId: LOCAL_OWNER, moduleId: sample.moduleId };
    const builder = countingBuilder();
    const app = createApp({ db: database.db, buildPanel: builder });

    await setPanelSource(database.db, scope, "стар код");
    await app.request(`/api/modules/${scope.moduleId}/panel`);
    await ensureSamplePanel(database.db, scope);
    const html = await (await app.request(`/api/modules/${scope.moduleId}/panel`)).text();
    expect(html).toBe(samplePanelSource());

    // Същият код: нищо не се пипа и няма нова сборка.
    await ensureSamplePanel(database.db, scope);
    await app.request(`/api/modules/${scope.moduleId}/panel`);
    expect(builder.calls).toBe(2);
  });
});

describe("рестарт на сървъра", () => {
  it("след рестарт панелът се отваря без нова сборка", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kolega-restart-"));
    const config = loadConfig({ PORT: "0", DATABASE_URL: `pglite://${dir}` });
    const panelOf = async (port: number) => {
      const { modules } = (await (
        await fetch(`http://localhost:${port}/api/modules`)
      ).json()) as ModulesResponse;
      const response = await fetch(`http://localhost:${port}/api/modules/${modules[0]?.id}/panel`);
      return { status: response.status, html: await response.text() };
    };

    try {
      const builder = countingBuilder(buildPanel);
      const first = await startServer(config, { sampleModule: true, buildPanel: builder });
      const built = await panelOf(first.port).finally(() => first.close());
      expect(built.status).toBe(200);
      expect(built.html).toContain("Нова тренировка");
      expect(builder.calls).toBe(1);

      const second = await startServer(config, { sampleModule: true, buildPanel: neverBuild });
      const stored = await panelOf(second.port).finally(() => second.close());
      expect(stored.status).toBe(200);
      expect(stored.html).toBe(built.html);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("известия за промени по записите", () => {
  /** Чете потока със събития, докато се съберат толкова събития. */
  async function readEvents(response: Response, count: number, afterOpen?: () => Promise<void>) {
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("Потокът няма тяло.");
    }
    const decoder = new TextDecoder();
    let text = "";
    const events = () => [...text.matchAll(/^event: (.+)$/gm)].map((match) => match[1]);
    let opened = false;
    while (events().length < count) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      text += decoder.decode(chunk.value, { stream: true });
      if (!opened && events().includes("ready")) {
        opened = true;
        await afterOpen?.();
      }
    }
    await reader.cancel();
    return events();
  }

  it("нов запис от колегата в чата стига до отворения панел като събитие", async () => {
    const scope = await newModule();
    const entry = await openDataEntry(database.db, scope);
    const app = createApp({ db: database.db });

    const response = await app.request(`/api/modules/${scope.moduleId}/events`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");

    const events = await readEvents(response, 4, async () => {
      // Така ще пише колегата в чата: през същия вход за данните.
      const added = await entry.add(
        { type: "тренировка", fields: { дата: "2026-11-30", вид: "бягане" } },
        "colleague",
      );
      await entry.update(added.id, { fields: { километри: 5 } }, "user");
      await entry.remove(added.id, "user");
    });
    expect(events).toEqual(["ready", "records-changed", "records-changed", "records-changed"]);
  });

  it("отказан запис и запис на друг колега не пращат събитие", async () => {
    const trainer = await newModule();
    const finance = await newModule({ markdown: FINANCE });
    const trainerEntry = await openDataEntry(database.db, trainer);
    const financeEntry = await openDataEntry(database.db, finance);
    const app = createApp({ db: database.db });

    const response = await app.request(`/api/modules/${finance.moduleId}/events`);
    const events = await readEvents(response, 2, async () => {
      await trainerEntry.add(
        { type: "тренировка", fields: { дата: "2026-11-30", вид: "бягане" } },
        "colleague",
      );
      await financeEntry.add({ type: "разход", fields: {} }, "colleague").catch(() => {});
      await financeEntry.add({ type: "разход", fields: { сума: 3 } }, "colleague");
    });
    // Само последният запис е на този колега и е минал: точно едно събитие.
    expect(events).toEqual(["ready", "records-changed"]);
  });

  it("действие от панела също праща събитие", async () => {
    const scope = await newModule();
    const app = createApp({ db: database.db });
    const response = await app.request(`/api/modules/${scope.moduleId}/events`);
    const events = await readEvents(response, 2, async () => {
      const reply = await app.request(`/api/modules/${scope.moduleId}/panel/tools`, {
        method: "POST",
        body: JSON.stringify({
          name: "records_add",
          arguments: { type: "тренировка", fields: { дата: "2026-11-30", вид: "бягане" } },
        }),
      });
      expect(reply.status).toBe(200);
    });
    expect(events).toEqual(["ready", "records-changed"]);
  });

  it("общият вход по HTTP връща отказа със статус и причина", async () => {
    const scope = await newModule();
    const app = createApp({ db: database.db });
    const call = (body: string) =>
      app.request(`/api/modules/${scope.moduleId}/panel/tools`, { method: "POST", body });

    expect((await call("не е JSON")).status).toBe(400);
    expect((await call(JSON.stringify({ name: "records_remove", arguments: {} }))).status).toBe(
      404,
    );
    const invalid = await call(
      JSON.stringify({ name: "records_add", arguments: { type: "тренировка", fields: {} } }),
    );
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ ok: false, error: { code: "invalid_record" } });
  });
});

import type { PanelToolResponse } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectPanelHost, type PanelHost } from "./host";

/**
 * Приложението срещу панел, който праща каквото си иска. Панелът тук е истински
 * iframe в jsdom, а съобщенията му пристигат като събития `message` с неговия
 * прозорец за източник, точно както в браузъра.
 */

type Reply = {
  id?: unknown;
  method?: string;
  params?: unknown;
  result?: { isError?: boolean; structuredContent?: PanelToolResponse; [key: string]: unknown };
  error?: { code: number; message: string };
};

const hosts: PanelHost[] = [];

beforeEach(() => {
  // Пакетът описва всяко съобщение в конзолата. В теста това е само шум.
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const host of hosts.splice(0)) {
    host.close();
  }
  document.body.replaceChildren();
});

function openPanel(moduleId = "треньор") {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const target = iframe.contentWindow as Window;
  const replies: Reply[] = [];
  vi.spyOn(target, "postMessage").mockImplementation((message: unknown) => {
    replies.push(message as Reply);
  });

  const ok: PanelToolResponse = { ok: true, result: { records: [] } };
  const callTool = vi.fn(async (): Promise<PanelToolResponse> => ok);
  const host = connectPanelHost({
    target,
    moduleId,
    context: { theme: "light", tokens: { "--background": "white" } },
    callTool,
  });
  hosts.push(host);

  /** Съобщение от панела. С друг `source` е съобщение от чужд прозорец. */
  const send = (data: unknown, source: Window = target) => {
    window.dispatchEvent(new MessageEvent("message", { data, source }));
  };
  const replyTo = (id: unknown) => vi.waitFor(() => findReply(replies, id));
  const request = (id: number, method: string, params?: unknown) => {
    send({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    return replyTo(id);
  };
  /** Ръкостискането на MCP Apps, след което приложението приема действия. */
  const initialize = async () => {
    const reply = await request(1, "ui/initialize", {
      protocolVersion: "2026-01-26",
      appInfo: { name: "panel", version: "1" },
      appCapabilities: {},
    });
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    return reply;
  };
  return { host, target, replies, callTool, send, request, initialize };
}

function findReply(replies: Reply[], id: unknown): Reply {
  const reply = replies.find((candidate) => candidate.id === id);
  if (!reply) {
    throw new Error(`Още няма отговор на съобщение ${String(id)}.`);
  }
  return reply;
}

describe("общият вход откъм приложението", () => {
  it("подава на панела темата и tokens при свързването", async () => {
    const panel = openPanel();
    const reply = await panel.initialize();
    expect(reply.result?.hostContext).toMatchObject({
      theme: "light",
      "kolega/tokens": { "--background": "white" },
    });
  });

  it("само добавя кой колега пита: панелът не може да го избере", async () => {
    const panel = openPanel("треньор");
    await panel.initialize();

    const reply = await panel.request(2, "tools/call", {
      name: "records_list",
      arguments: { type: "тренировка", moduleId: "финанси" },
      moduleId: "финанси",
      _meta: { moduleId: "финанси" },
    });
    expect(reply.result?.structuredContent).toEqual({ ok: true, result: { records: [] } });
    // Колегата идва от връзката на този iframe. Аргументите минават както са: сървърът ги проверява.
    expect(panel.callTool).toHaveBeenCalledExactlyOnceWith("треньор", "records_list", {
      type: "тренировка",
      moduleId: "финанси",
    });
  });

  it("отказ от сървъра стига до панела като отказано действие", async () => {
    const panel = openPanel();
    const refused: PanelToolResponse = {
      ok: false,
      error: { code: "invalid_record", message: "Записът не е приет.", issues: [] },
    };
    panel.callTool.mockResolvedValueOnce(refused);
    await panel.initialize();

    const reply = await panel.request(2, "tools/call", { name: "records_add", arguments: {} });
    expect(reply.result?.isError).toBe(true);
    expect(reply.result?.structuredContent).toEqual(refused);
  });

  it("когато сървърът не отговаря, панелът получава отказ, а приложението не пада", async () => {
    const panel = openPanel();
    panel.callTool.mockRejectedValueOnce(new Error("няма връзка"));
    await panel.initialize();

    const reply = await panel.request(2, "tools/call", { name: "records_list", arguments: {} });
    expect(reply.result?.structuredContent).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
  });

  it("казва на панела, че записите са се сменили, чак след като е свързан", async () => {
    const panel = openPanel();
    panel.host.recordsChanged();
    await panel.initialize();
    expect(panel.replies.filter((reply) => reply.method?.includes("list_changed"))).toEqual([]);

    await vi.waitFor(() => {
      panel.host.recordsChanged();
      expect(panel.replies.map((reply) => reply.method)).toContain(
        "notifications/resources/list_changed",
      );
    });
  });

  it("при сменена тема праща на панела новите tokens", async () => {
    const panel = openPanel();
    await panel.initialize();
    panel.host.setContext({ theme: "dark", tokens: { "--background": "black" } });

    await vi.waitFor(() =>
      expect(panel.replies).toContainEqual(
        expect.objectContaining({
          method: "ui/notifications/host-context-changed",
          params: { theme: "dark", "kolega/tokens": { "--background": "black" } },
        }),
      ),
    );
  });
});

describe("лоши съобщения от панела", () => {
  it.each([
    ["текст", "здравей"],
    ["число", 42],
    ["null", null],
    ["масив", [1, 2, 3]],
    ["обект, който не е JSON-RPC", { hello: "world" }],
    ["грешна версия", { jsonrpc: "1.0", id: 7, method: "tools/call" }],
    ["метод, който не е текст", { jsonrpc: "2.0", id: 7, method: { name: "tools/call" } }],
  ])("съобщение с грешна форма се пропуска: %s", async (_label, junk) => {
    const panel = openPanel();
    await panel.initialize();
    const before = panel.replies.length;

    expect(() => panel.send(junk)).not.toThrow();

    // Връзката е жива: следващото редовно действие минава.
    const reply = await panel.request(2, "tools/call", { name: "records_list", arguments: {} });
    expect(reply.result?.structuredContent).toMatchObject({ ok: true });
    expect(panel.replies.length).toBe(before + 1);
    expect(panel.callTool).toHaveBeenCalledTimes(1);
  });

  it.each([
    "records/deleteAll",
    "resources/read",
    "sampling/createMessage",
    "ui/open-link",
    "ui/message",
  ])("непознат метод се отказва: %s", async (method) => {
    const panel = openPanel();
    await panel.initialize();

    const reply = await panel.request(2, method, {});
    expect(reply.error?.code).toBe(-32601);
    expect(reply.result).toBeUndefined();
    expect(panel.callTool).not.toHaveBeenCalled();
  });

  it.each(["records_remove", "records_update", "../../chat/messages", "__proto__"])(
    "непознато действие се отказва, без да стигне до сървъра: %s",
    async (name) => {
      const panel = openPanel();
      await panel.initialize();

      const reply = await panel.request(2, "tools/call", { name, arguments: {} });
      expect(reply.result?.isError).toBe(true);
      expect(reply.result?.structuredContent).toMatchObject({
        ok: false,
        error: { code: "unknown_tool" },
      });
      expect(panel.callTool).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["без параметри", undefined],
    ["име, което не е текст", { name: 5, arguments: {} }],
    ["аргументи, които не са обект", { name: "records_list", arguments: "всичко" }],
  ])("действие с грешна форма се отказва: %s", async (_label, params) => {
    const panel = openPanel();
    await panel.initialize();

    const reply = await panel.request(2, "tools/call", params);
    expect(reply.error).toBeDefined();
    expect(panel.callTool).not.toHaveBeenCalled();
  });

  it("съобщение от друг прозорец не се приема", async () => {
    const panel = openPanel("треньор");
    await panel.initialize();
    const stranger = document.createElement("iframe");
    document.body.append(stranger);
    const before = panel.replies.length;

    panel.send(
      {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: { name: "records_add", arguments: {} },
      },
      stranger.contentWindow as Window,
    );
    panel.send(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "records_add", arguments: {} },
      },
      window,
    );
    // Редовно съобщение след тях: ако чуждите бяха приети, щяха да са извикани преди него.
    await panel.request(2, "tools/call", { name: "records_list", arguments: {} });

    expect(panel.callTool).toHaveBeenCalledExactlyOnceWith("треньор", "records_list", {});
    expect(panel.replies.length).toBe(before + 1);
  });

  it("всеки панел е вързан за своя колега", async () => {
    const trainer = openPanel("треньор");
    const finance = openPanel("финанси");
    await trainer.initialize();
    await finance.initialize();

    await finance.request(2, "tools/call", { name: "records_list", arguments: {} });
    expect(finance.callTool).toHaveBeenCalledExactlyOnceWith("финанси", "records_list", {});
    expect(trainer.callTool).not.toHaveBeenCalled();
  });
});

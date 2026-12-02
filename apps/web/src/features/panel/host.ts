import {
  isPanelTool,
  PANEL_TOKENS_KEY,
  type PanelToolName,
  type PanelToolResponse,
} from "@kolega/shared";
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import type { PanelContext } from "./tokens";

/**
 * Страната на приложението в общия вход на панела: JSON-RPC през `postMessage`
 * по MCP Apps. Всеки панел има своя връзка, вързана за прозореца на своя iframe
 * и за своя колега. Панелът не казва кой колега е и не може да го смени:
 * приложението го добавя само, според това кой iframe праща.
 *
 * `AppBridge` проверява формата на всяко съобщение. Съобщение, което не е
 * JSON-RPC, се пропуска, а непознат метод получава отказ. Тук се проверява и
 * името на действието: към сървъра тръгват само познатите.
 */

export type PanelHost = {
  /** Казва на панела да вземе записите наново. */
  recordsChanged(): void;
  /** Подава на панела темата и tokens на приложението. */
  setContext(context: PanelContext): void;
  close(): void;
};

type CallTool = (
  moduleId: string,
  name: PanelToolName,
  args: Record<string, unknown>,
) => Promise<PanelToolResponse>;

const toHostContext = (context: PanelContext) => ({
  theme: context.theme,
  [PANEL_TOKENS_KEY]: context.tokens,
});

function refusal(message: string): PanelToolResponse {
  return { ok: false, error: { code: "unknown_tool", message, issues: [] } };
}

export function connectPanelHost(options: {
  /** Прозорецът на iframe-а на панела. Само съобщения от него се приемат. */
  target: Window;
  moduleId: string;
  context: PanelContext;
  callTool: CallTool;
}): PanelHost {
  const { target, moduleId, callTool } = options;
  const bridge = new AppBridge(
    null,
    { name: "kolega", version: "1" },
    { serverTools: {} },
    { hostContext: toHostContext(options.context) },
  );
  let ready = false;
  let closed = false;

  bridge.oninitialized = () => {
    ready = true;
  };

  bridge.oncalltool = async (params) => {
    let response: PanelToolResponse;
    if (!isPanelTool(params.name)) {
      response = refusal("Панелът поиска непознато действие.");
    } else {
      try {
        response = await callTool(moduleId, params.name, params.arguments ?? {});
      } catch {
        response = {
          ok: false,
          error: { code: "unavailable", message: "Сървърът не отговаря.", issues: [] },
        };
      }
    }
    return {
      content: [{ type: "text", text: response.ok ? "ok" : response.error.message }],
      structuredContent: response,
      isError: !response.ok,
    };
  };

  const transport = new PostMessageTransport(target, target);
  // Лошо съобщение от панела не е грешка на приложението: пропуска се.
  transport.onerror = () => {};
  bridge.onerror = () => {};
  bridge.connect(transport).catch((error: unknown) => {
    if (!closed) {
      console.error("Панелът не се свърза:", error);
    }
  });

  return {
    recordsChanged() {
      if (ready && !closed) {
        bridge.sendResourceListChanged().catch(() => {});
      }
    },
    setContext(context) {
      if (!closed) {
        bridge.setHostContext(toHostContext(context));
      }
    },
    close() {
      closed = true;
      bridge.close().catch(() => {});
    },
  };
}

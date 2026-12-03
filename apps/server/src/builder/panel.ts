import type { ModelMessage } from "ai";
import { type AgentUsage, runAgent } from "../chat/agent.ts";
import { t } from "../i18n/bg.ts";
import type { Model } from "../models/layer.ts";
import type { PanelBuilder } from "../panel/build.ts";

/** Колко пъти моделът може да върне код, който не се събира, преди да се откажем. */
export const MAX_PANEL_ATTEMPTS = 3;

export type GeneratedPanel =
  | { ok: true; source: string; html: string }
  /** `source` е последният върнат код: черновата остава и когато не се събира. */
  | { ok: false; source: string; error: string };

/** Кодът от отговора на модела: блокът с код, а ако няма блок, целият текст. */
export function codeOf(text: string): string {
  const block = /```(?:tsx|ts|typescript|jsx)?[^\n]*\n([\s\S]*?)```/.exec(text);
  return `${(block?.[1] ?? text).trim()}\n`;
}

/**
 * Пише кода на панела в нов чист контекст: инструкциите за код, спецификацията и
 * описанието на каталога. Нищо от чата, паметта или разговора със строителя.
 * Код, който не минава проверката на типовете или сборката, се връща на модела
 * с грешката, до `MAX_PANEL_ATTEMPTS` опита общо.
 *
 * С `change` моделът получава и предишния код с желанието на потребителя („Поправи“).
 */
export async function generatePanel(options: {
  model: Model;
  spec: string;
  catalog: string;
  buildPanel: PanelBuilder;
  change?: { source: string; wish: string } | undefined;
  onUsage?: ((usage: AgentUsage) => void) | undefined;
}): Promise<GeneratedPanel> {
  const messages: ModelMessage[] = [
    { role: "user", content: t.builder.codegen.request(options.spec, options.catalog) },
  ];
  if (options.change) {
    messages.push(
      { role: "assistant", content: `\`\`\`tsx\n${options.change.source}\`\`\`` },
      { role: "user", content: t.builder.codegen.change(options.change.wish) },
    );
  }

  let last: GeneratedPanel = { ok: false, source: "", error: "" };
  for (let attempt = 1; attempt <= MAX_PANEL_ATTEMPTS; attempt += 1) {
    const reply = await runAgent({
      model: options.model,
      label: "codegen",
      instructions: t.builder.codegen.instructions,
      messages,
    });
    options.onUsage?.(reply.usage);
    const source = codeOf(reply.text);
    const built = await options.buildPanel(source);
    if (built.ok) {
      return { ok: true, source, html: built.html };
    }
    last = { ok: false, source, error: built.error };
    messages.push(
      { role: "assistant", content: reply.text },
      { role: "user", content: t.builder.codegen.buildError(built.error) },
    );
  }
  return last;
}

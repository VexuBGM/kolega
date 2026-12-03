import type { PanelRecord, PanelToolName, PanelToolResponse } from "@kolega/shared";
import { useEffect, useRef } from "react";
import { ThemeToggle } from "@/features/theme/ThemeToggle";
import { t } from "@/i18n/bg";
import { connectPanelHost } from "./host";
import { readPanelContext, watchPanelContext } from "./tokens";

/** Адресът на страницата с всички блокове на панела: образец, не екран на продукта. */
export const PANEL_CATALOG_PATH = "/katalog";

/**
 * Общият вход за страницата с блоковете. Тя не е колега, затова записите ѝ са
 * само в паметта на тази страница и не стигат до сървъра.
 */
function memoryTools() {
  const records: PanelRecord[] = [];
  return async (
    _moduleId: string,
    name: PanelToolName,
    args: Record<string, unknown>,
  ): Promise<PanelToolResponse> => {
    const type = String(args.type ?? "");
    if (name === "records_add") {
      const now = new Date().toISOString();
      const record: PanelRecord = {
        id: String(records.length + 1),
        type,
        fields: (args.fields ?? {}) as Record<string, unknown>,
        goalId: null,
        createdAt: now,
        updatedAt: now,
      };
      records.unshift(record);
      return { ok: true, result: record };
    }
    const found = records.filter((record) => record.type === type);
    return {
      ok: true,
      result: { records: found, count: found.length, hasMore: false, sum: null, average: null },
    };
  };
}

/** Всички блокове от каталога на панела, събрани и показани като панел на колега. */
export function PanelCatalog() {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (!target) {
      return;
    }
    const host = connectPanelHost({
      target,
      moduleId: "katalog",
      context: readPanelContext(),
      callTool: memoryTools(),
    });
    const stopContext = watchPanelContext(() => host.setContext(readPanelContext()));
    return () => {
      stopContext();
      host.close();
    };
  }, []);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <h1 className="font-display font-semibold text-lg tracking-tight">{t.panel.catalog}</h1>
        <ThemeToggle />
      </header>
      <main className="min-h-0 flex-1 bg-background">
        <iframe
          ref={frame}
          data-testid="panel-frame"
          title={t.panel.catalog}
          sandbox="allow-scripts"
          src="/api/panel-catalog"
          className="block h-full w-full border-0"
        />
      </main>
    </div>
  );
}

import type { ModuleDetails } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { PanelFrame } from "@/features/panel/PanelFrame";
import { t } from "@/i18n/bg";
import { fetchModule } from "@/lib/modules-api";
import { colleagueChatPath } from "./ColleagueChatScreen";

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "failed" }
  | { kind: "loaded"; module: ModuleDetails };

function Notice(props: { text: string; details?: string }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      <p role="status" className="text-muted-foreground">
        {props.text}
      </p>
      {props.details && (
        <pre data-testid="panel-error" className="overflow-x-auto whitespace-pre-wrap text-sm">
          {props.details}
        </pre>
      )}
    </div>
  );
}

/** Екранът на един колега: панелът му е основното съдържание. */
export function ColleagueScreen(props: {
  moduleId: string;
  load?: (moduleId: string) => Promise<ModuleDetails | undefined>;
}) {
  const { moduleId, load = fetchModule } = props;
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let current = true;
    load(moduleId).then(
      (module) => current && setState(module ? { kind: "loaded", module } : { kind: "missing" }),
      () => current && setState({ kind: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [moduleId, load]);

  const module = state.kind === "loaded" ? state.module : undefined;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-3 border-b px-4 py-2">
        <a
          href="/"
          aria-label={t.colleagues.back}
          className="grid size-control shrink-0 place-items-center rounded-full font-semibold text-lg hover:bg-muted"
        >
          ‹
        </a>
        {module && <Avatar name={module.name} />}
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-semibold leading-tight">
            {module?.name ?? t.colleagues.title}
          </h1>
          {module && <p className="truncate text-muted-foreground text-xs">{module.description}</p>}
        </div>
        {module && (
          <a
            href={colleagueChatPath(module.id)}
            aria-label={t.colleagues.openChatLabel(module.name)}
            className="flex h-control shrink-0 items-center rounded-lg border border-border px-3 font-semibold text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
          >
            {t.colleagues.openChat}
          </a>
        )}
      </header>
      <main className="min-h-0 flex-1 bg-background">
        {state.kind === "loading" && <Notice text={t.colleagues.loading} />}
        {state.kind === "missing" && <Notice text={t.colleagues.missing} />}
        {state.kind === "failed" && <Notice text={t.colleagues.failed} />}
        {module?.panel.status === "none" && <Notice text={t.panel.none} />}
        {module?.panel.status === "error" && (
          <Notice text={t.panel.broken} details={module.panel.message} />
        )}
        {module?.panel.status === "ready" && (
          <PanelFrame
            moduleId={module.id}
            panelKey={module.panel.key}
            title={t.panel.title(module.name)}
          />
        )}
      </main>
    </div>
  );
}

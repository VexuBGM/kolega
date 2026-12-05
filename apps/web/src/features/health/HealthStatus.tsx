import type { HealthResponse } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { t } from "@/i18n/bg";
import { fetchHealth } from "@/lib/api";
import { cn } from "@/lib/utils";

const RETRY_MS = 3000;

type State =
  | { kind: "checking" }
  | { kind: "unreachable" }
  | { kind: "answered"; health: HealthResponse };

function StatusLine(props: { testId: string; ok: boolean; text: string }) {
  return (
    <li className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className={cn("size-2 shrink-0 rounded-full", props.ok ? "bg-success" : "bg-destructive")}
      />
      <span data-testid={props.testId}>{props.text}</span>
    </li>
  );
}

/** Показва дали сървърът и базата отговарят. */
export function HealthStatus({ load = fetchHealth }: { load?: () => Promise<HealthResponse> }) {
  const [state, setState] = useState<State>({ kind: "checking" });

  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      load().then(
        (health) => current && setState({ kind: "answered", health }),
        () => {
          if (current) {
            setState({ kind: "unreachable" });
            // Мрежата често се връща по-късно от събитието „online“: пробва пак.
            timer = setTimeout(check, RETRY_MS);
          }
        },
      );
    };
    check();
    window.addEventListener("online", check);
    return () => {
      current = false;
      clearTimeout(timer);
      window.removeEventListener("online", check);
    };
  }, [load]);

  return (
    <Card className="w-full max-w-sm">
      <CardTitle as="h2">{t.health.title}</CardTitle>
      <div>
        {state.kind === "checking" && (
          <p role="status" className="text-muted-foreground">
            {t.health.checking}
          </p>
        )}
        {state.kind === "unreachable" && (
          <ul className="flex flex-col gap-2">
            <StatusLine testId="status-server" ok={false} text={t.health.serverDown} />
          </ul>
        )}
        {state.kind === "answered" && (
          <ul className="flex flex-col gap-2">
            <StatusLine testId="status-server" ok text={t.health.serverOk} />
            <StatusLine
              testId="status-database"
              ok={state.health.database === "ok"}
              text={state.health.database === "ok" ? t.health.databaseOk : t.health.databaseDown}
            />
          </ul>
        )}
      </div>
    </Card>
  );
}

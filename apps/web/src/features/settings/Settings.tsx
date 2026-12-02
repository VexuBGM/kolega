import type { MemoryFact, MemoryResponse } from "@kolega/shared";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { t } from "@/i18n/bg";
import { type MemoryApi, memoryApi } from "@/lib/memory-api";

/** Паметта на един участник: списък с факти, всеки с бутон за триене. */
function MemoryGroup(props: {
  title: string;
  facts: MemoryFact[];
  onRemove: (fact: MemoryFact) => void;
}) {
  return (
    <Card role="group" aria-label={props.title}>
      <CardTitle>{props.title}</CardTitle>
      {props.facts.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.settings.empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {props.facts.map((fact) => (
            <li key={fact.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{fact.text}</span>
              <Button
                variant="ghost"
                aria-label={t.settings.removeLabel(fact.text)}
                onClick={() => props.onRemove(fact)}
              >
                {t.settings.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Настройките: какво помнят KOLEGA и колегите, с възможност да се изтрие факт. */
export function Settings({ api = memoryApi }: { api?: MemoryApi }) {
  /** `null` значи, че паметта още се зарежда. */
  const [memory, setMemory] = useState<MemoryResponse | null>(null);
  const [failure, setFailure] = useState<"load" | "remove" | null>(null);

  useEffect(() => {
    let current = true;
    api.load().then(
      (loaded) => current && setMemory(loaded),
      () => current && setFailure("load"),
    );
    return () => {
      current = false;
    };
  }, [api]);

  async function remove(fact: MemoryFact) {
    setFailure(null);
    try {
      await api.remove(fact.id);
    } catch {
      setFailure("remove");
      return;
    }
    const without = (facts: MemoryFact[]) => facts.filter((entry) => entry.id !== fact.id);
    setMemory(
      (state) =>
        state && {
          kolega: without(state.kolega),
          colleagues: state.colleagues.map((entry) => ({ ...entry, facts: without(entry.facts) })),
        },
    );
  }

  return (
    <section
      aria-label={t.settings.title}
      className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
    >
      <h2 className="font-display font-semibold text-xl">{t.settings.title}</h2>
      <h3 className="font-semibold text-lg">{t.settings.memory}</h3>
      <p className="text-muted-foreground">{t.settings.memoryIntro}</p>
      {memory === null && failure !== "load" && (
        <p role="status" className="text-muted-foreground">
          {t.settings.loading}
        </p>
      )}
      {failure === "load" && (
        <p role="alert" className="text-destructive">
          {t.settings.loadFailed}
        </p>
      )}
      {failure === "remove" && (
        <p role="alert" className="text-destructive">
          {t.settings.removeFailed}
        </p>
      )}
      {memory && (
        <>
          <MemoryGroup
            title={t.settings.kolegaMemory}
            facts={memory.kolega}
            onRemove={(fact) => void remove(fact)}
          />
          {memory.colleagues.map((entry) => (
            <MemoryGroup
              key={entry.colleague.id}
              title={entry.colleague.name}
              facts={entry.facts}
              onRemove={(fact) => void remove(fact)}
            />
          ))}
        </>
      )}
    </section>
  );
}

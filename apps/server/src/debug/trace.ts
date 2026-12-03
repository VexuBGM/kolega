import type { ModelMessage, SystemModelMessage } from "ai";

/**
 * Следата на агентите за дебъг: какво е получил моделът и какво е извикал при всяко
 * пускане на агент. Пази се само в паметта и само с `KOLEGA_DEBUG=1`.
 */
export type Trace = {
  at: string;
  /** Кой агент: KOLEGA, името на колега, builder, codegen, compact. */
  label: string;
  instructions: string | SystemModelMessage[];
  /** Съобщенията към модела. Стъпките с tools се добавят в същия списък. */
  messages: ModelMessage[];
  steps: { text: string; calls: unknown[]; results: unknown[] }[];
};

/** Колко последни пускания се пазят. */
const MAX_TRACES = 40;

let enabled = false;
const traces: Trace[] = [];

export function enableTraces(on = true): void {
  enabled = on;
  traces.length = 0;
}

/** Започва следа за едно пускане на агент. Без дебъг не пази нищо. */
export function traceAgent(
  start: Pick<Trace, "label" | "instructions" | "messages">,
): Trace | undefined {
  if (!enabled) {
    return undefined;
  }
  const trace: Trace = { at: new Date().toISOString(), ...start, steps: [] };
  traces.push(trace);
  if (traces.length > MAX_TRACES) {
    traces.shift();
  }
  return trace;
}

/** Последните следи, от най-старата към най-новата. */
export function listTraces(last = MAX_TRACES): Trace[] {
  return traces.slice(-last);
}

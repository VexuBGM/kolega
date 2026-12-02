import type { ReactNode } from "react";
import { formatNumber, withUnit } from "./format.ts";

/** Общото за двете графики: мащаб, мрежа, надписи и празно състояние. */

export type Point = { label: string; value: number | null };

/** Размерите на рисунката. SVG-то се разтяга до ширината на картата си. */
export const WIDTH = 328;
const HEIGHT = 146;
export const LEFT = 26;
export const RIGHT = 8;
export const TOP = 18;
export const BOTTOM = 120;

/** Кръгъл връх на скалата: 16,9 → 20, 140 → 150. */
function niceMax(max: number): number {
  if (max <= 0) {
    return 1;
  }
  const step = 10 ** Math.floor(Math.log10(max));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * step >= max) {
      return factor * step;
    }
  }
  return 10 * step;
}

export type Scale = { max: number; y: (value: number) => number };

export function scaleOf(points: readonly Point[]): Scale {
  const max = niceMax(Math.max(0, ...points.map((point) => point.value ?? 0)));
  return { max, y: (value) => BOTTOM - (value / max) * (BOTTOM - TOP) };
}

/** Последната стойност, която я има: тя се пише над графиката. */
export function lastIndex(points: readonly Point[]): number {
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index]?.value !== null && points[index]?.value !== undefined) {
      return index;
    }
  }
  return -1;
}

export function ChartCard(props: {
  block: string;
  title: string | undefined;
  points: readonly Point[];
  unit: string | undefined;
  empty: string | undefined;
  testId: string | undefined;
  scale: Scale;
  children: ReactNode;
}) {
  const { points, scale } = props;
  const hasData = points.some((point) => point.value !== null);
  const summary = points
    .map((point) => `${point.label}: ${withUnit(formatNumber(point.value), props.unit)}`)
    .join(", ");
  return (
    <section className="card chart" data-block={props.block} data-testid={props.testId}>
      {props.title && <h2 className="card-title">{props.title}</h2>}
      {hasData ? (
        // Стойностите за екранен четец, без заглавието: то не бива да се бърка с етикет на поле.
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary}>
          {[0, scale.max / 2, scale.max].map((value) => (
            <g key={value}>
              <line
                className="chart-grid"
                x1={LEFT}
                x2={WIDTH - RIGHT}
                y1={scale.y(value)}
                y2={scale.y(value)}
              />
              <text x={0} y={scale.y(value) + 3}>
                {formatNumber(value)}
              </text>
            </g>
          ))}
          {props.children}
        </svg>
      ) : (
        <p className="muted">{props.empty ?? "Още няма данни."}</p>
      )}
    </section>
  );
}

/** Надписът на една точка под оста. */
export const axisLabel = (x: number, label: string) => (
  <text x={x} y={138} textAnchor="middle">
    {label}
  </text>
);

/** Последната стойност с мерната единица, над точката си. */
export const valueLabel = (
  x: number,
  y: number,
  value: number | null,
  unit?: string,
  anchor: "middle" | "end" = "middle",
) => (
  <text className="chart-value" x={x} y={y - 7} textAnchor={anchor}>
    {withUnit(formatNumber(value), unit)}
  </text>
);

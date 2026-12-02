import {
  axisLabel,
  BOTTOM,
  ChartCard,
  LEFT,
  lastIndex,
  RIGHT,
  scaleOf,
  valueLabel,
  WIDTH,
} from "./chart.tsx";

export type LineChartProps = {
  title?: string;
  /** Точките отляво надясно. `null` е точка без стойност: линията я прескача. */
  points: readonly { label: string; value: number | null }[];
  /** Мерната единица на последната стойност, която се пише над точката ѝ. */
  unit?: string;
  /** Текстът, когато няма нито една стойност. */
  empty?: string;
  testId?: string;
};

/**
 * Линейна графика в карта: как се мени една стойност във времето, с оцветена
 * площ под линията и последната стойност отгоре. Например „тегло по седмици“.
 */
export function LineChart(props: LineChartProps) {
  const { points } = props;
  const scale = scaleOf(points);
  const step = (WIDTH - LEFT - RIGHT - 16) / Math.max(points.length - 1, 1);
  const x = (index: number) => LEFT + 8 + step * index;
  const present = points
    .map((point, index) => ({ index, value: point.value }))
    .filter((point): point is { index: number; value: number } => point.value !== null);
  const line = present.map((point) => `${x(point.index)},${scale.y(point.value)}`).join(" ");
  const first = present[0];
  const lastPresent = present.at(-1);
  const last = lastIndex(points);

  return (
    <ChartCard
      block="line-chart"
      title={props.title}
      points={points}
      unit={props.unit}
      empty={props.empty}
      testId={props.testId}
      scale={scale}
    >
      {first && lastPresent && (
        <polygon
          className="chart-area"
          points={`${x(first.index)},${BOTTOM} ${line} ${x(lastPresent.index)},${BOTTOM}`}
        />
      )}
      <polyline className="chart-line" points={line} />
      {present.map((point) => (
        <circle
          key={point.index}
          className="chart-dot"
          cx={x(point.index)}
          cy={scale.y(point.value)}
          r={3.5}
        />
      ))}
      {points.map((point, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: точките нямат свой ключ, мястото им е ключът.
        <g key={`${point.label}-${index}`}>{axisLabel(x(index), point.label)}</g>
      ))}
      {last >= 0 &&
        valueLabel(
          x(last),
          scale.y(points[last]?.value ?? 0),
          points[last]?.value ?? null,
          props.unit,
          // Последната точка е до десния край: надписът е вляво от нея, за да не се реже.
          last === points.length - 1 ? "end" : "middle",
        )}
    </ChartCard>
  );
}

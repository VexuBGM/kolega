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

export type BarChartProps = {
  title?: string;
  /** Стълбовете отляво надясно. `null` е стълб без стойност (празно място). */
  points: readonly { label: string; value: number | null }[];
  /** Мерната единица на последната стойност, която се пише над стълба ѝ. */
  unit?: string;
  /** Текстът, когато няма нито една стойност. */
  empty?: string;
  testId?: string;
};

/**
 * Стълбовидна графика в карта: по стълб на период (седмица, месец). Последният
 * стълб е наситен и има стойността си отгоре, предните са бледи. За сравнение на
 * периоди, например „разходи по месеци“ или „прочетени страници по седмици“.
 */
export function BarChart(props: BarChartProps) {
  const { points } = props;
  const scale = scaleOf(points);
  const slot = (WIDTH - LEFT - RIGHT) / Math.max(points.length, 1);
  const barWidth = Math.min(24, slot * 0.7);
  const last = lastIndex(points);
  const center = (index: number) => LEFT + slot * index + slot / 2;

  return (
    <ChartCard
      block="bar-chart"
      title={props.title}
      points={points}
      unit={props.unit}
      empty={props.empty}
      testId={props.testId}
      scale={scale}
    >
      {points.map((point, index) => {
        const top = scale.y(point.value ?? 0);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: точките нямат свой ключ, мястото им е ключът.
          <g key={`${point.label}-${index}`}>
            {point.value !== null && (
              <rect
                className={index === last ? "chart-bar" : "chart-bar chart-bar-old"}
                x={center(index) - barWidth / 2}
                y={top}
                width={barWidth}
                height={Math.max(BOTTOM - top, 0)}
                rx={4}
              />
            )}
            {axisLabel(center(index), point.label)}
          </g>
        );
      })}
      {last >= 0 &&
        valueLabel(
          center(last),
          scale.y(points[last]?.value ?? 0),
          points[last]?.value ?? null,
          props.unit,
        )}
    </ChartCard>
  );
}

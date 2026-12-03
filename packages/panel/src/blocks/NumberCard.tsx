import { formatNumber } from "./format.ts";

export type NumberCardProps = {
  label: string;
  /** Числото. Липсващо (`null` или `undefined`) се показва като „–“. */
  value: number | string | null | undefined;
  unit?: string;
  /** Кратка бележка под числото, например „с 12 повече от миналата седмица“. */
  note?: string;
  /** `data-testid` на самото число. */
  testId?: string;
};

/**
 * Карта с едно голямо число и надпис над него. Няколко карти една до друга се
 * слагат в `<div className="nums">`: по две на ред в тесен панел, по четири в широк.
 */
export function NumberCard(props: NumberCardProps) {
  const value = typeof props.value === "string" ? props.value : formatNumber(props.value);
  return (
    <div className="card num" data-block="number-card">
      <div className="num-label">{props.label}</div>
      <div className="num-value" data-testid={props.testId}>
        {value}
        {props.unit && value !== "–" && <span className="num-unit"> {props.unit}</span>}
      </div>
      {props.note && <div className="num-note">{props.note}</div>}
    </div>
  );
}

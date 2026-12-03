import { formatNumber } from "./format.ts";

export type ProgressProps = {
  /** Какво се гони, например „12 прочетени книги до края на годината“. */
  label: string;
  /** Докъде е стигнато. Липсващо е 0. */
  value: number | null | undefined;
  /** Целта. Цел 0 или по-малко е 0%. */
  goal: number;
  unit?: string;
  /** Кратка бележка под лентата, например „остават 19 дни“. */
  note?: string;
  /** Голям тъмен блок най-отгоре на панела, за главната цел. Без него е обикновена карта. */
  prominent?: boolean;
  testId?: string;
};

/**
 * Напредък към цел: колко от колко, процент и лента. С `prominent` е голям тъмен
 * блок за главната цел на колегата, иначе е карта сред другите.
 */
export function Progress(props: ProgressProps) {
  const value = props.value ?? 0;
  const percent =
    props.goal > 0 ? Math.round(Math.min(Math.max(value / props.goal, 0), 1) * 100) : 0;
  const unit = props.unit ? ` ${props.unit}` : "";
  const bar = (
    <div
      className="progress-track"
      role="progressbar"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <i style={{ width: `${percent}%` }} />
    </div>
  );

  if (props.prominent) {
    return (
      <section className="progress progress-hero" data-block="progress" data-testid={props.testId}>
        <div className="progress-label">{props.label}</div>
        <div className="progress-value">
          {formatNumber(value)} <small>{`от ${formatNumber(props.goal)}${unit}`}</small>
        </div>
        {bar}
        <div className="progress-footer">
          <span>{percent}%</span>
          {props.note && <span>{props.note}</span>}
        </div>
      </section>
    );
  }

  return (
    <section className="card progress" data-block="progress" data-testid={props.testId}>
      <div className="progress-row">
        <b>{props.label}</b>
        <span>{percent}%</span>
      </div>
      {bar}
      <div className="progress-row progress-footer">
        <span>{`${formatNumber(value)} от ${formatNumber(props.goal)}${unit}`}</span>
        {props.note && <span>{props.note}</span>}
      </div>
    </section>
  );
}

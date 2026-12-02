import { formatNumber, withUnit } from "./format.ts";

export type ListItem = {
  /** Неповторим ключ, например `record.id`. */
  id?: string;
  title: string;
  /** Втори ред под заглавието, по-блед. */
  subtitle?: string;
  /** Стойност вдясно. Числото се пише на български („2,5“). */
  value?: number | string;
  unit?: string;
};

export type ListProps = {
  title?: string;
  items: readonly ListItem[];
  /** Текстът, когато няма нито един елемент. */
  empty?: string;
  /** Грешка при взимането на данните, например `useRecords(...).error`. */
  error?: string;
  testId?: string;
};

/**
 * Списък в карта: по един ред със заглавие, бледа бележка отдолу и стойност вдясно.
 * За кратки списъци (последни покупки, задачи за днес). За много колони ползвай `Table`.
 */
export function List(props: ListProps) {
  const { items } = props;
  return (
    <section className="card" data-block="list" data-testid={props.testId}>
      {props.title && <h2 className="card-title">{props.title}</h2>}
      {props.error && (
        <p className="error" role="alert">
          {props.error}
        </p>
      )}
      {items.length === 0 ? (
        <p className="muted">{props.empty ?? "Още няма нищо тук."}</p>
      ) : (
        <ul className="list">
          {items.map((item, index) => (
            <li key={item.id ?? index} className="list-item">
              <span className="list-text">
                <span className="list-title">{item.title}</span>
                {item.subtitle && <span className="list-subtitle">{item.subtitle}</span>}
              </span>
              {item.value !== undefined && (
                <span className="list-value">
                  {withUnit(
                    typeof item.value === "number" ? formatNumber(item.value) : item.value,
                    item.unit,
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

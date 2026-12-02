import { formatDate, formatNumber } from "./format.ts";

export type TableColumn = {
  /** Името на полето в реда, например „километри“. */
  field: string;
  label: string;
  /**
   * Как се пише стойността: „number“ е число вдясно („7,5“), „date“ е ден и месец
   * („30.11“), функция пише каквото върне. Без него: текстът, както е.
   */
  format?: "number" | "date" | ((value: unknown) => string);
};

export type TableProps = {
  title?: string;
  columns: readonly TableColumn[];
  /** Редовете. За записи: `records.map((r) => ({ id: r.id, ...r.fields }))`. */
  rows: readonly Record<string, unknown>[];
  /** Текстът, когато няма нито един ред. */
  empty?: string;
  /** Грешка при взимането на данните, например `useRecords(...).error`. */
  error?: string;
  testId?: string;
};

function cell(column: TableColumn, value: unknown): string {
  if (typeof column.format === "function") {
    return column.format(value);
  }
  if (column.format === "number") {
    return formatNumber(value);
  }
  if (column.format === "date") {
    return formatDate(value);
  }
  if (value === undefined || value === null || value === "") {
    return "–";
  }
  return typeof value === "number" ? formatNumber(value) : String(value);
}

/**
 * Таблица в карта: колони с имена и по ред на запис. Числовите колони са вдясно.
 * Широка таблица се плъзга настрани в картата си и не разпъва панела.
 */
export function Table(props: TableProps) {
  const { columns, rows } = props;
  return (
    <section className="card" data-block="table" data-testid={props.testId}>
      {props.title && <h2 className="card-title">{props.title}</h2>}
      {props.error && (
        <p className="error" role="alert">
          {props.error}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="muted">{props.empty ?? "Още няма записи."}</p>
      ) : (
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column.field} className={column.format === "number" ? "number" : ""}>
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={typeof row.id === "string" ? row.id : index}>
                  {columns.map((column) => (
                    <td key={column.field} className={column.format === "number" ? "number" : ""}>
                      {cell(column, row[column.field])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

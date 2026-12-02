import { toIsoDate } from "./format.ts";

export type CalendarProps = {
  title?: string;
  /** Месецът като „ГГГГ-ММ“. Без него е текущият. */
  month?: string;
  /** Събитията. Дните с поне едно събитие са отбелязани в месеца. */
  events: readonly { date: string; label?: string }[];
  testId?: string;
};

const WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "нд"];

/** Дните на месеца, подредени по седмици от понеделник. Празните места са `null`. */
function weeksOf(year: number, month: number): (number | null)[][] {
  const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const days = new Date(year, month, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ];
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/**
 * Месечен календар в карта: седмиците от понеделник, днешният ден е в рамка, а
 * дните със събития са отбелязани. Под него са събитията от месеца по ред.
 */
export function Calendar(props: CalendarProps) {
  const today = toIsoDate(new Date());
  const [year = 0, month = 0] = (props.month ?? today.slice(0, 7)).split("-").map(Number);
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  const events = props.events
    .filter((event) => event.date.startsWith(prefix))
    .sort((a, b) => a.date.localeCompare(b.date));
  const marked = new Set(events.map((event) => Number(event.date.slice(8, 10))));
  const monthName = new Date(year, month - 1, 1).toLocaleDateString("bg-BG", {
    month: "long",
    year: "numeric",
  });

  return (
    <section className="card" data-block="calendar" data-testid={props.testId}>
      <h2 className="card-title">{props.title ?? monthName}</h2>
      <table className="calendar" aria-label={monthName}>
        <thead>
          <tr>
            {WEEKDAYS.map((day) => (
              <th key={day}>{day}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(year, month).map((week) => (
            <tr key={week.find((day) => day !== null)}>
              {week.map((day, index) => {
                const iso = day === null ? "" : `${prefix}${String(day).padStart(2, "0")}`;
                const classes = [
                  marked.has(day ?? 0) ? "calendar-marked" : "",
                  iso === today ? "calendar-today" : "",
                ].join(" ");
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: денят от седмицата е мястото си.
                  <td key={index} className={classes.trim() || undefined}>
                    {day}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {events.length === 0 ? (
        <p className="muted">Няма събития този месец.</p>
      ) : (
        <ul className="list">
          {events.map((event, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: два еднакви дни се различават по мястото си.
            <li key={`${event.date}-${index}`} className="list-item">
              <span className="list-title">{event.label ?? "Събитие"}</span>
              <span className="list-value">
                {event.date.slice(8, 10)}.{event.date.slice(5, 7)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

import { BarChart, Button, Form, NumberCard, Progress, Table, useRecords } from "@kolega/panel";
import { useState } from "react";

/**
 * Панелът на примерния колега „Треньор“, написан на ръка само с блокове от
 * каталога. По-късно такъв код пише строителят. Подредбата е „Таблото отпред“
 * (#55): целта, числата, графиката и тренировките с форма за нова.
 */

const TYPE = "тренировка";
const WEEKS = 8;
/** Целта засега е в кода: общият вход още не дава целите на колегата. */
const GOAL = { label: "Цел: 10 км без спиране", km: 10 };

const pad = (value: number) => String(value).padStart(2, "0");
const toIsoDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Понеделниците на последните седмици, най-старият пръв. */
function mondays(count: number): Date[] {
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(monday);
    day.setDate(monday.getDate() - 7 * (count - 1 - index));
    return day;
  });
}

function thisWeek(): { from: string; to: string } {
  const [monday = new Date()] = mondays(1);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: toIsoDate(monday), to: toIsoDate(sunday) };
}

const kmOf = (fields: Record<string, unknown>) =>
  typeof fields.километри === "number" ? fields.километри : 0;

export default function TrainerPanel() {
  const [formOpen, setFormOpen] = useState(false);
  const weeks = mondays(WEEKS);
  const workouts = useRecords({ type: TYPE });
  const week = useRecords({
    type: TYPE,
    period: { field: "дата", ...thisWeek() },
    aggregate: "километри",
  });
  const recent = useRecords({
    type: TYPE,
    period: { field: "дата", from: toIsoDate(weeks[0] ?? new Date()) },
  });
  const records = workouts.data?.records ?? [];
  const longest = Math.max(0, ...records.map((record) => kmOf(record.fields)));

  const kmByWeek = weeks.map((monday, index) => {
    const from = toIsoDate(monday);
    const next = weeks[index + 1];
    const to = next ? toIsoDate(next) : "9999-12-31";
    const km = (recent.data?.records ?? [])
      .filter((record) => {
        const date = String(record.fields.дата ?? "");
        return date >= from && date < to;
      })
      .reduce((sum, record) => sum + kmOf(record.fields), 0);
    return { label: `${monday.getDate()}.${monday.getMonth() + 1}`, value: km };
  });

  return (
    <main className="panel">
      <Progress
        prominent
        label={GOAL.label}
        value={longest}
        goal={GOAL.km}
        unit="км"
        note={`Най-дълго досега: ${longest.toLocaleString("bg-BG")} км`}
      />

      <div className="nums">
        <NumberCard label="Тази седмица" value={week.data?.sum ?? 0} unit="км" testId="week-km" />
        <NumberCard
          label="Тренировки тази седмица"
          value={week.data?.count ?? 0}
          testId="week-count"
        />
        <NumberCard
          label="Средно на тренировка"
          value={week.data?.average ?? 0}
          unit="км"
          testId="week-average"
        />
        <NumberCard
          label="Тренировки общо"
          value={workouts.data?.count ?? 0}
          testId="total-count"
        />
      </div>

      <div className="two">
        <BarChart
          title="Километри по седмици"
          points={recent.data ? kmByWeek : []}
          unit="км"
          testId="km-chart"
        />
        <div className="stack">
          <div className="section">
            <h1 className="section-title">Тренировки</h1>
            <Button
              label={formOpen ? "Затвори" : "+ Нова"}
              variant={formOpen ? "secondary" : "primary"}
              onClick={() => setFormOpen(!formOpen)}
            />
          </div>
          {formOpen && (
            <Form
              title="Нова тренировка"
              type={TYPE}
              testId="new-workout"
              fields={[
                { name: "дата", label: "Дата", kind: "date", initial: "today", required: true },
                { name: "вид", label: "Вид", required: true, placeholder: "Леко бягане" },
                { name: "километри", label: "Километри", kind: "number" },
                { name: "минути", label: "Минути", kind: "number" },
              ]}
              submitLabel="Запиши тренировка"
              onSaved={() => setFormOpen(false)}
            />
          )}
          <Table
            testId="workouts"
            error={workouts.error}
            empty={workouts.data ? "Още няма тренировки. Запиши първата с „+ Нова“." : ""}
            columns={[
              { field: "дата", label: "Дата", format: "date" },
              { field: "вид", label: "Вид" },
              { field: "километри", label: "Км", format: "number" },
              { field: "минути", label: "Минути", format: "number" },
            ]}
            rows={
              workouts.data ? records.map((record) => ({ id: record.id, ...record.fields })) : []
            }
          />
        </div>
      </div>
    </main>
  );
}

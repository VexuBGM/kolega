import { addRecord, PanelError, useRecords } from "@kolega/panel";
import { useState } from "react";

/**
 * Панелът на примерния колега „Треньор“, написан на ръка. По-късно такъв код
 * пише строителят. Числата са най-отгоре, под тях са тренировките и формата за нова.
 */

const TYPE = "тренировка";

const pad = (value: number) => String(value).padStart(2, "0");
const toIsoDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Понеделник и неделя на текущата седмица. */
function thisWeek(): { from: string; to: string } {
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { from: toIsoDate(monday), to: toIsoDate(sunday) };
}

const formatNumber = (value: unknown) =>
  typeof value === "number" ? value.toLocaleString("bg-BG", { maximumFractionDigits: 1 }) : "–";

const formatDate = (value: unknown) =>
  typeof value === "string" ? value.split("-").reverse().slice(0, 2).join(".") : "–";

function NumberCard(props: { label: string; value: string; unit?: string; testId: string }) {
  return (
    <div className="card num">
      <div className="num-label">{props.label}</div>
      <div className="num-value" data-testid={props.testId}>
        {props.value}
        {props.unit && <span className="num-unit"> {props.unit}</span>}
      </div>
    </div>
  );
}

function NewWorkout(props: { onSaved: () => void }) {
  const [date, setDate] = useState(() => toIsoDate(new Date()));
  const [kind, setKind] = useState("");
  const [km, setKm] = useState("");
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  /** Празно поле не се праща. Всичко друго се праща както е: проверката е на сървъра. */
  const numberOf = (text: string) =>
    text.trim() === "" ? undefined : Number(text.replace(",", "."));

  async function save() {
    setSaving(true);
    setError(undefined);
    try {
      await addRecord({
        type: TYPE,
        fields: {
          дата: date,
          вид: kind.trim(),
          ...(numberOf(km) !== undefined && { километри: numberOf(km) }),
          ...(numberOf(minutes) !== undefined && { минути: numberOf(minutes) }),
        },
      });
      props.onSaved();
    } catch (problem) {
      setError(
        problem instanceof PanelError ? problem.message : "Не успях да запиша тренировката.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card aside" data-testid="new-workout">
      <h2 className="card-title">Нова тренировка</h2>
      <div className="form">
        <label className="field">
          Дата
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="field">
          Вид
          <input
            value={kind}
            placeholder="Леко бягане"
            onChange={(event) => setKind(event.target.value)}
          />
        </label>
        <label className="field">
          Километри
          <input inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} />
        </label>
        <label className="field">
          Минути
          <input
            inputMode="decimal"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
        </label>
        {error && (
          <p className="error wide" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="btn btn-primary wide"
          disabled={saving || kind.trim() === ""}
          onClick={save}
        >
          Запиши тренировка
        </button>
      </div>
    </div>
  );
}

export default function TrainerPanel() {
  const [formOpen, setFormOpen] = useState(false);
  const workouts = useRecords({ type: TYPE });
  const week = useRecords({
    type: TYPE,
    period: { field: "дата", ...thisWeek() },
    aggregate: "километри",
  });
  const records = workouts.data?.records ?? [];

  return (
    <main className="panel">
      <div className="nums">
        <NumberCard
          label="Тази седмица"
          value={formatNumber(week.data?.sum ?? 0)}
          unit="км"
          testId="week-km"
        />
        <NumberCard
          label="Тренировки тази седмица"
          value={String(week.data?.count ?? 0)}
          testId="week-count"
        />
        <NumberCard
          label="Средно на тренировка"
          value={formatNumber(week.data?.average ?? 0)}
          unit="км"
          testId="week-average"
        />
        <NumberCard
          label="Тренировки общо"
          value={String(workouts.data?.count ?? 0)}
          testId="total-count"
        />
      </div>

      <div className="section">
        <h1 className="section-title">Тренировки</h1>
        <button
          type="button"
          className={formOpen ? "btn" : "btn btn-primary"}
          onClick={() => setFormOpen(!formOpen)}
        >
          {formOpen ? "Затвори" : "+ Нова"}
        </button>
      </div>

      <div className={formOpen ? "columns stack" : "stack"}>
        {formOpen && <NewWorkout onSaved={() => setFormOpen(false)} />}
        <div className="card" data-testid="workouts">
          {workouts.error && (
            <p className="error" role="alert">
              {workouts.error}
            </p>
          )}
          {workouts.data && records.length === 0 && (
            <p className="muted">Още няма тренировки. Запиши първата с „+ Нова“.</p>
          )}
          {records.length > 0 && (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Дата</th>
                    <th>Вид</th>
                    <th className="number">Км</th>
                    <th className="number">Минути</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id}>
                      <td>{formatDate(record.fields.дата)}</td>
                      <td>{String(record.fields.вид ?? "")}</td>
                      <td className="number">{formatNumber(record.fields.километри)}</td>
                      <td className="number">{formatNumber(record.fields.минути)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

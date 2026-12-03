import type { PanelRecord } from "@kolega/shared";
import { useId, useState } from "react";
import { PanelError } from "../client.ts";
import { addRecord } from "../records.ts";
import { toIsoDate } from "./format.ts";

export type FormField = {
  /** Името на полето в записа, както е в типа запис на колегата. */
  name: string;
  label: string;
  /** „text“ е по подразбиране. „number“ приема и запетая („7,5“). */
  kind?: "text" | "number" | "date" | "select";
  /** Изборите за „select“. */
  options?: readonly string[];
  /** Докато полето е празно, бутонът за запис не работи. */
  required?: boolean;
  placeholder?: string;
  /** Началната стойност. За „date“ „today“ е днешната дата. */
  initial?: string;
  /** Полето заема целия ред, не половината. */
  wide?: boolean;
};

export type FormProps = {
  title?: string;
  /** Типът запис, който формата добавя, например „тренировка“. */
  type: string;
  fields: readonly FormField[];
  /** Надписът на бутона. Без него е „Запиши“. */
  submitLabel?: string;
  /** Вика се след успешен запис, например за да се скрие формата. */
  onSaved?: (record: PanelRecord) => void;
  testId?: string;
};

const initialOf = (field: FormField) =>
  field.initial === "today" && field.kind === "date"
    ? toIsoDate(new Date())
    : (field.initial ?? field.options?.[0] ?? "");

const initialValues = (fields: readonly FormField[]) =>
  Object.fromEntries(fields.map((field) => [field.name, initialOf(field)]));

/**
 * Форма в карта, която добавя запис през общия вход. Полетата са по две на ред,
 * докато има място. Празно поле не се праща. Проверката на записа е на сървъра:
 * отказът се показва над бутона, а след успешен запис формата се изчиства.
 */
export function Form(props: FormProps) {
  const { fields } = props;
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(fields));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const missing = fields.some(
    (field) => field.required && (values[field.name] ?? "").trim() === "",
  );

  async function save() {
    setSaving(true);
    setError(undefined);
    const record: Record<string, unknown> = {};
    for (const field of fields) {
      const text = (values[field.name] ?? "").trim();
      if (text !== "") {
        // Число се праща както е: „пет“ става невалидно число и сървърът го отказва.
        record[field.name] = field.kind === "number" ? Number(text.replace(",", ".")) : text;
      }
    }
    try {
      const saved = await addRecord({ type: props.type, fields: record });
      setValues(initialValues(fields));
      props.onSaved?.(saved);
    } catch (problem) {
      setError(problem instanceof PanelError ? problem.message : "Не успях да запиша.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card" data-block="form" data-testid={props.testId}>
      {props.title && <h2 className="card-title">{props.title}</h2>}
      <div className="form">
        {fields.map((field) => {
          const fieldId = `${id}-${field.name}`;
          const value = values[field.name] ?? "";
          const change = (next: string) =>
            setValues((current) => ({ ...current, [field.name]: next }));
          return (
            <label
              key={field.name}
              className={field.wide ? "field wide" : "field"}
              htmlFor={fieldId}
            >
              {field.label}
              {field.kind === "select" ? (
                <select id={fieldId} value={value} onChange={(event) => change(event.target.value)}>
                  {(field.options ?? []).map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              ) : (
                <input
                  id={fieldId}
                  type={field.kind === "date" ? "date" : "text"}
                  inputMode={field.kind === "number" ? "decimal" : undefined}
                  value={value}
                  placeholder={field.placeholder}
                  onChange={(event) => change(event.target.value)}
                />
              )}
            </label>
          );
        })}
        {error && (
          <p className="error wide" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="btn btn-primary wide"
          disabled={saving || missing}
          onClick={save}
        >
          {props.submitLabel ?? "Запиши"}
        </button>
      </div>
    </section>
  );
}

import {
  BarChart,
  Button,
  Calendar,
  Form,
  LineChart,
  List,
  NumberCard,
  Progress,
  Table,
  useRecords,
} from "@kolega/panel";
import { type ReactNode, useState } from "react";

/**
 * Страницата с всички блокове от каталога, с примерни данни. Събира се и върви
 * като панел на колега, със същия CSP. Не е колега: записите ѝ са само в паметта
 * на страницата.
 */

const WEEKS = [
  { label: "5.10", value: 9.5 },
  { label: "12.10", value: 12 },
  { label: "19.10", value: 11.2 },
  { label: "26.10", value: 14.8 },
  { label: "2.11", value: 13 },
  { label: "9.11", value: 16.5 },
  { label: "16.11", value: 15.4 },
  { label: "23.11", value: 16.9 },
];

const WEIGHT = [
  { label: "2.11", value: 78.4 },
  { label: "9.11", value: 77.9 },
  { label: "16.11", value: 78.1 },
  { label: "23.11", value: 77.2 },
  { label: "30.11", value: 76.8 },
];

const WORKOUTS = [
  { id: "1", дата: "2026-11-30", вид: "Дълго бягане", километри: 7.5, минути: 46 },
  { id: "2", дата: "2026-11-28", вид: "Интервали", километри: 5, минути: 29 },
  { id: "3", дата: "2026-11-26", вид: "Леко бягане", километри: 5.9, минути: 37 },
  { id: "4", дата: "2026-11-24", вид: "Силова", минути: 40 },
];

const month = new Date().toISOString().slice(0, 7);

function Block(props: { name: string; children: ReactNode }) {
  return (
    <div className="stack">
      <h2 className="section-title">{props.name}</h2>
      {props.children}
    </div>
  );
}

export default function CatalogPanel() {
  const [clicks, setClicks] = useState(0);
  const notes = useRecords({ type: "бележка" });

  return (
    <main className="panel">
      <h1 className="section-title">Блоковете на панела</h1>

      <Block name="Progress">
        <Progress
          prominent
          label="Цел: 10 км без спиране до 20 декември"
          value={7.5}
          goal={10}
          unit="км"
          note="остават 19 дни"
        />
        <Progress label="Спестяване за отпуска" value={1240} goal={2000} unit="лв" />
      </Block>

      <Block name="NumberCard">
        <div className="nums">
          <NumberCard
            label="Последни 7 дни"
            value={18.4}
            unit="км"
            note="+1,5 км спрямо предните"
          />
          <NumberCard label="Тренировки за 30 дни" value={11} note="+2" />
          <NumberCard label="Средно темпо" value="6:09" unit="мин/км" />
          <NumberCard label="Седмици поред" value={8} note="най-дългата ти серия" />
        </div>
      </Block>

      <div className="two">
        <Block name="BarChart">
          <BarChart title="Километри по седмици" points={WEEKS} unit="км" />
        </Block>
        <Block name="LineChart">
          <LineChart title="Тегло по седмици" points={WEIGHT} unit="кг" />
        </Block>
      </div>

      <Block name="Table">
        <Table
          title="Тренировки"
          columns={[
            { field: "дата", label: "Дата", format: "date" },
            { field: "вид", label: "Вид" },
            { field: "километри", label: "Км", format: "number" },
            { field: "минути", label: "Минути", format: "number" },
          ]}
          rows={WORKOUTS}
        />
      </Block>

      <div className="two">
        <Block name="List">
          <List
            title="Разходи днес"
            items={[
              { id: "1", title: "Кафе", subtitle: "08:40", value: 3.2, unit: "лв" },
              { id: "2", title: "Обяд", subtitle: "13:10", value: 14.5, unit: "лв" },
              { id: "3", title: "Билет за градския", subtitle: "18:05", value: 1.6, unit: "лв" },
            ]}
          />
        </Block>
        <Block name="Calendar">
          <Calendar
            month={month}
            events={[
              { date: `${month}-06`, label: "Дълго бягане, 8 км" },
              { date: `${month}-12`, label: "Зъболекар" },
              { date: `${month}-20`, label: "Цел: 10 км" },
            ]}
          />
        </Block>
      </div>

      <div className="two">
        <Block name="Form">
          <Form
            title="Нова бележка"
            type="бележка"
            fields={[
              { name: "текст", label: "Бележка", required: true, wide: true },
              { name: "дата", label: "Дата", kind: "date", initial: "today" },
              {
                name: "важност",
                label: "Важност",
                kind: "select",
                options: ["нормална", "висока"],
              },
            ]}
          />
          <List
            testId="saved-notes"
            title="Записани от формата"
            empty="Запиши бележка и тя ще се появи тук."
            items={(notes.data?.records ?? []).map((record) => ({
              id: record.id,
              title: String(record.fields.текст ?? ""),
              subtitle: String(record.fields.важност ?? ""),
            }))}
          />
        </Block>
        <Block name="Button">
          <div className="section">
            <Button label="+ Нова" onClick={() => setClicks(clicks + 1)} />
            <Button label="Затвори" variant="secondary" />
            <Button label="Изключен" disabled />
          </div>
          <p className="muted">{`Натиснат ${clicks} пъти.`}</p>
        </Block>
      </div>
    </main>
  );
}

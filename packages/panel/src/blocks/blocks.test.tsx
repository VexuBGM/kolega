import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps, ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callTool, PanelError } from "../client.ts";
import * as blocks from "./index.ts";

vi.mock(import("../client.ts"), async (original) => ({
  ...(await original()),
  callTool: vi.fn(),
}));

type Blocks = typeof blocks;
type Case<Name extends keyof Blocks> = {
  sample: ComponentProps<Blocks[Name]>;
  empty: ComponentProps<Blocks[Name]>;
  /** Текст, който се вижда само с примерните данни. */
  shows: string;
};

/**
 * Всеки блок с примерни и с празни данни. Типът изисква случай за всеки блок
 * от каталога: нов блок без тест не минава проверката на типовете.
 */
const CASES: { [Name in keyof Blocks]: Case<Name> } = {
  List: {
    sample: {
      title: "Покупки",
      items: [
        { id: "1", title: "Мляко", subtitle: "Лидл", value: 2.5, unit: "лв" },
        { id: "2", title: "Хляб" },
      ],
    },
    empty: { items: [] },
    shows: "Мляко",
  },
  Table: {
    sample: {
      title: "Тренировки",
      columns: [
        { field: "дата", label: "Дата", format: "date" },
        { field: "вид", label: "Вид" },
        { field: "километри", label: "Км", format: "number" },
      ],
      rows: [{ id: "1", дата: "2026-11-30", вид: "Дълго бягане", километри: 7.5 }],
    },
    empty: { columns: [], rows: [] },
    shows: "Дълго бягане",
  },
  NumberCard: {
    sample: { label: "Последни 7 дни", value: 18.4, unit: "км", note: "+1,5 км" },
    empty: { label: "Последни 7 дни", value: null },
    shows: "18,4",
  },
  LineChart: {
    sample: {
      title: "Километри по седмици",
      unit: "км",
      points: [
        { label: "16.11", value: 15.4 },
        { label: "23.11", value: 16.9 },
      ],
    },
    empty: { points: [] },
    shows: "16,9 км",
  },
  BarChart: {
    sample: {
      title: "Километри по седмици",
      unit: "км",
      points: [
        { label: "16.11", value: 15.4 },
        { label: "23.11", value: 16.9 },
      ],
    },
    empty: { points: [] },
    shows: "16,9 км",
  },
  Progress: {
    sample: { label: "10 км без спиране", value: 7.5, goal: 10, unit: "км", note: "19 дни" },
    empty: { label: "Цел", value: null, goal: 0 },
    shows: "75%",
  },
  Calendar: {
    sample: {
      title: "Декември",
      month: "2026-12",
      events: [{ date: "2026-12-06", label: "Дълго бягане" }],
    },
    empty: { month: "2026-12", events: [] },
    shows: "Дълго бягане",
  },
  Button: {
    sample: { label: "+ Нова", onClick: () => {} },
    empty: { label: "" },
    shows: "+ Нова",
  },
  Form: {
    sample: {
      title: "Нова тренировка",
      type: "тренировка",
      fields: [
        { name: "вид", label: "Вид", required: true },
        { name: "километри", label: "Километри", kind: "number" },
      ],
      submitLabel: "Запиши тренировка",
    },
    empty: { type: "тренировка", fields: [] },
    shows: "Километри",
  },
};

const ALL: Record<string, unknown> = { ...blocks };

let consoleErrors: unknown[][] = [];

beforeEach(() => {
  consoleErrors = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    consoleErrors.push(args);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("каталог на панела", () => {
  it("има точно деветте блока", () => {
    expect(Object.keys(blocks).sort()).toEqual(
      [
        "BarChart",
        "Button",
        "Calendar",
        "Form",
        "LineChart",
        "List",
        "NumberCard",
        "Progress",
        "Table",
      ].sort(),
    );
  });

  for (const [name, testCase] of Object.entries(CASES)) {
    const Block = ALL[name] as ComponentType<Record<string, unknown>>;

    it(`${name} се показва с примерни данни`, () => {
      const { container } = render(<Block {...testCase.sample} />);
      expect(container.querySelector("[data-block]")).not.toBeNull();
      expect(container.textContent).toContain(testCase.shows);
      expect(consoleErrors).toEqual([]);
    });

    it(`${name} се показва с празни данни`, () => {
      const { container } = render(<Block {...testCase.empty} />);
      expect(container.querySelector("[data-block]")).not.toBeNull();
      expect(container.textContent).not.toContain(testCase.shows);
      expect(consoleErrors).toEqual([]);
    });
  }
});

describe("формата записва през общия вход", () => {
  const fields = CASES.Form.sample.fields;

  it("праща полетата като запис и казва, че е записала", async () => {
    vi.mocked(callTool).mockResolvedValue({ id: "1" });
    const onSaved = vi.fn();
    render(<blocks.Form type="тренировка" fields={fields} onSaved={onSaved} />);

    const save = screen.getByRole("button", { name: "Запиши" });
    expect(save).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByLabelText("Вид"), { target: { value: " Интервали " } });
    fireEvent.change(screen.getByLabelText("Километри"), { target: { value: "5,5" } });
    fireEvent.click(save);

    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(callTool).toHaveBeenCalledWith("records_add", {
      type: "тренировка",
      fields: { вид: "Интервали", километри: 5.5 },
    });
  });

  it("показва отказа на сървъра и не казва, че е записала", async () => {
    vi.mocked(callTool).mockRejectedValue(new PanelError("Километри трябва да е число."));
    const onSaved = vi.fn();
    render(<blocks.Form type="тренировка" fields={fields} onSaved={onSaved} />);

    fireEvent.change(screen.getByLabelText("Вид"), { target: { value: "Интервали" } });
    fireEvent.change(screen.getByLabelText("Километри"), { target: { value: "пет" } });
    fireEvent.click(screen.getByRole("button", { name: "Запиши" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Километри трябва да е число.");
    expect(onSaved).not.toHaveBeenCalled();
  });
});

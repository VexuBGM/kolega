import type { MemoryResponse } from "@kolega/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import type { MemoryApi } from "@/lib/memory-api";
import { MemorySettings } from "./Settings";

afterEach(cleanup);

const at = "2026-12-01T20:00:00.000Z";

function memory(): MemoryResponse {
  return {
    kolega: [{ id: 1, text: "Казва се Мария.", createdAt: at }],
    colleagues: [
      {
        colleague: { id: "coach", name: "Треньор" },
        facts: [
          { id: 2, text: "Има контузия на коляното.", createdAt: at },
          { id: 3, text: "Бяга сутрин.", createdAt: at },
        ],
      },
      { colleague: { id: "money", name: "Финанси" }, facts: [] },
    ],
  };
}

function fakeApi(options: { failRemove?: boolean } = {}) {
  const removed: number[] = [];
  const api: MemoryApi = {
    load: async () => memory(),
    remove: async (id) => {
      if (options.failRemove) {
        throw new Error("няма връзка");
      }
      removed.push(id);
    },
  };
  return { api, removed };
}

const group = (name: string) => screen.findByRole("group", { name });

describe("настройки: памет", () => {
  it("показва общата памет на KOLEGA и паметта на всеки колега поотделно", async () => {
    render(<MemorySettings api={fakeApi().api} />);

    expect(within(await group(t.settings.kolegaMemory)).getByText("Казва се Мария.")).toBeTruthy();
    const coach = await group("Треньор");
    expect(within(coach).getByText("Има контузия на коляното.")).toBeTruthy();
    expect(within(coach).queryByText("Казва се Мария.")).toBeNull();
    expect(within(await group("Финанси")).getByText(t.settings.empty)).toBeTruthy();
  });

  it("изтрива факт: казва го на сървъра и фактът изчезва", async () => {
    const { api, removed } = fakeApi();
    render(<MemorySettings api={api} />);

    const coach = await group("Треньор");
    fireEvent.click(
      within(coach).getByRole("button", {
        name: t.settings.removeLabel("Има контузия на коляното."),
      }),
    );

    await waitFor(() => expect(within(coach).queryByText("Има контузия на коляното.")).toBeNull());
    expect(removed).toEqual([2]);
    expect(within(coach).getByText("Бяга сутрин.")).toBeTruthy();
  });

  it("при неуспешно триене фактът остава и има съобщение", async () => {
    render(<MemorySettings api={fakeApi({ failRemove: true }).api} />);

    const coach = await group("Треньор");
    fireEvent.click(
      within(coach).getByRole("button", { name: t.settings.removeLabel("Бяга сутрин.") }),
    );

    expect((await screen.findByRole("alert")).textContent).toBe(t.settings.removeFailed);
    expect(within(coach).getByText("Бяга сутрин.")).toBeTruthy();
  });

  it("при грешка при зареждане казва това", async () => {
    render(
      <MemorySettings
        api={{
          load: () => Promise.reject(new Error("няма връзка")),
          remove: async () => {},
        }}
      />,
    );

    expect((await screen.findByRole("alert")).textContent).toBe(t.settings.loadFailed);
  });
});

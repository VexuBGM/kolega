import type { ModuleSummary, ModuleVersion, TrashEntry } from "@kolega/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import type { ColleaguesApi } from "@/lib/settings-api";
import { ColleagueSettings } from "./ColleagueSettings";

afterEach(cleanup);

/** Сървър в паметта: колегите и кошчето. */
function fakeApi() {
  let colleagues: ModuleSummary[] = [
    { id: "coach", name: "Треньор", description: "Тренировки." },
    { id: "money", name: "Финанси", description: "Разходи." },
  ];
  let trash: TrashEntry[] = [];
  let versions: ModuleVersion[] = [
    {
      version: 2,
      summary: "Добавя проследяване на водата",
      createdAt: "2026-12-01T16:30:00.000Z",
      current: true,
    },
    { version: 1, summary: null, createdAt: "2026-11-20T09:00:00.000Z", current: false },
  ];
  const calls: string[] = [];
  const api: ColleaguesApi = {
    list: async () => colleagues,
    trash: async () => trash,
    remove: async (id) => {
      calls.push(`remove:${id}`);
      const colleague = colleagues.find((entry) => entry.id === id);
      colleagues = colleagues.filter((entry) => entry.id !== id);
      if (colleague) {
        trash = [
          ...trash,
          {
            id,
            name: colleague.name,
            deletedAt: "2026-12-01T12:00:00.000Z",
            purgeAt: "2026-12-31T12:00:00.000Z",
          },
        ];
      }
    },
    restore: async (id) => {
      calls.push(`restore:${id}`);
      const entry = trash.find((item) => item.id === id);
      trash = trash.filter((item) => item.id !== id);
      if (entry) {
        colleagues = [...colleagues, { id, name: entry.name, description: "" }];
      }
    },
    versions: async () => versions,
    restoreVersion: async (id, version) => {
      calls.push(`version:${id}:${version}`);
      versions = versions.map((entry) => ({ ...entry, current: entry.version === version }));
    },
  };
  return { api, calls };
}

const region = (name: string) => screen.findByRole("region", { name });

describe("настройки: колеги и кошче", () => {
  it("изтрива колега само след потвърждение и той отива в кошчето", async () => {
    const { api, calls } = fakeApi();
    let changes = 0;
    render(<ColleagueSettings api={api} onChange={() => changes++} />);

    fireEvent.click(
      await screen.findByRole("button", { name: t.settings.deleteColleagueLabel("Треньор") }),
    );
    // Без потвърждение нищо не се трие; „Отказ“ затваря въпроса.
    expect(calls).toEqual([]);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain(t.settings.confirmDelete("Треньор"));
    fireEvent.click(within(dialog).getByRole("button", { name: t.settings.confirmNo }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls).toEqual([]);

    fireEvent.click(
      screen.getByRole("button", { name: t.settings.deleteColleagueLabel("Треньор") }),
    );
    fireEvent.click(screen.getByRole("button", { name: t.settings.confirmYes }));

    const trash = await region(t.settings.trash);
    await waitFor(() => expect(within(trash).getByText("Треньор")).toBeTruthy());
    expect(within(trash).getByText(/31 декември 2026/)).toBeTruthy();
    expect(within(await region(t.settings.colleagues)).queryByText("Треньор")).toBeNull();
    expect(calls).toEqual(["remove:coach"]);
    expect(changes).toBe(1);
  });

  it("връща колега от кошчето", async () => {
    const { api, calls } = fakeApi();
    await api.remove("money");
    render(<ColleagueSettings api={api} />);

    fireEvent.click(
      await screen.findByRole("button", { name: t.settings.restoreLabel("Финанси") }),
    );

    const colleagues = await region(t.settings.colleagues);
    await waitFor(() => expect(within(colleagues).getByText("Финанси")).toBeTruthy());
    expect(within(await region(t.settings.trash)).getByText(t.settings.trashEmpty)).toBeTruthy();
    expect(calls).toEqual(["remove:money", "restore:money"]);
  });

  it("показва версиите на колегата с дата и кратко описание и връща версия след потвърждение", async () => {
    const { api, calls } = fakeApi();
    render(<ColleagueSettings api={api} />);

    fireEvent.click(
      await screen.findByRole("button", { name: t.settings.versionsLabel("Треньор") }),
    );
    const list = await region(t.settings.versionsLabel("Треньор"));
    await waitFor(() =>
      expect(within(list).getByText("Добавя проследяване на водата")).toBeTruthy(),
    );
    expect(within(list).getByText(t.settings.firstVersion)).toBeTruthy();
    expect(within(list).getByText(/1 декември 2026/)).toBeTruthy();
    expect(within(list).getByText(/20 ноември 2026/)).toBeTruthy();
    expect(within(list).getByText(t.settings.currentVersion)).toBeTruthy();

    fireEvent.click(within(list).getByRole("button", { name: t.settings.restoreVersionLabel(1) }));
    // Без потвърждение нищо не се връща.
    expect(calls).toEqual([]);
    const dialog = within(list).getByRole("alertdialog");
    expect(dialog.textContent).toContain(t.settings.confirmRestoreVersion);
    fireEvent.click(within(dialog).getByRole("button", { name: t.settings.restoreVersionYes }));

    await waitFor(() => expect(calls).toEqual(["version:coach:1"]));
    await waitFor(() =>
      expect(
        within(list).getByRole("button", { name: t.settings.restoreVersionLabel(2) }),
      ).toBeTruthy(),
    );
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyThemeChoice, readThemeChoice, saveThemeChoice, THEME_STORAGE_KEY } from "@/lib/theme";
import { ThemeToggle } from "./ThemeToggle";

const html = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  delete html.dataset.theme;
});
afterEach(cleanup);

describe("избор на тема", () => {
  it("без избор темата следва устройството", () => {
    expect(readThemeChoice()).toBe("system");
    applyThemeChoice("system");
    expect(html.dataset.theme).toBeUndefined();
  });

  it("ръчният избор се слага на <html> и се помни", () => {
    saveThemeChoice("dark");
    applyThemeChoice("dark");
    expect(html.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(readThemeChoice()).toBe("dark");
  });

  it("връщането към устройството маха избора", () => {
    saveThemeChoice("light");
    applyThemeChoice("light");
    saveThemeChoice("system");
    applyThemeChoice("system");
    expect(html.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("непозната запомнена стойност се чете като „следвай устройството“", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "розова");
    expect(readThemeChoice()).toBe("system");
  });

  it("index.html слага запомнената тема преди първото рисуване, със същия ключ", () => {
    const page = readFileSync(
      fileURLToPath(new URL("../../../index.html", import.meta.url)),
      "utf8",
    );
    const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    expect(script).toContain(`localStorage.getItem("${THEME_STORAGE_KEY}")`);
    expect(script).toContain("document.documentElement.dataset.theme");
    // Скриптът върши същото като applyThemeChoice(readThemeChoice()).
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    new Function(script)();
    expect(html.dataset.theme).toBe("dark");
  });
});

describe("ThemeToggle", () => {
  const pressed = () =>
    screen
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);

  it("показва трите избора и отбелязва текущия", () => {
    render(<ThemeToggle />);
    expect(screen.getByRole("group", { name: "Тема" })).toBeTruthy();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Системна",
      "Светла",
      "Тъмна",
    ]);
    expect(pressed()).toEqual(["Системна"]);
  });

  it("смяната важи веднага и се помни", () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Тъмна" }));
    expect(html.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(pressed()).toEqual(["Тъмна"]);

    cleanup();
    render(<ThemeToggle />);
    expect(pressed()).toEqual(["Тъмна"]);

    fireEvent.click(screen.getByRole("button", { name: "Системна" }));
    expect(html.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });
});

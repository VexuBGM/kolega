import type { ModuleDetails, PanelStatus } from "@kolega/shared";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColleagueList, colleagueIdFromPath, colleaguePath } from "./ColleagueList";
import { ColleagueScreen } from "./ColleagueScreen";

const sources: { url: string; closed: boolean }[] = [];

beforeEach(() => {
  // jsdom няма EventSource. Тук стига да се види кой поток е отворен и затворен.
  vi.stubGlobal(
    "EventSource",
    class {
      readonly entry: { url: string; closed: boolean };
      constructor(url: string) {
        this.entry = { url, closed: false };
        sources.push(this.entry);
      }
      addEventListener() {}
      close() {
        this.entry.closed = true;
      }
    },
  );
  vi.spyOn(console, "debug").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sources.length = 0;
});

const trainer = (panel: PanelStatus): ModuleDetails => ({
  id: "m-1",
  name: "Треньор",
  description: "Следи тренировките ти.",
  panel,
});

describe("адресът на колегата", () => {
  it("води към екрана на колегата и се чете обратно", () => {
    expect(colleaguePath("m-1")).toBe("/kolegi/m-1");
    expect(colleagueIdFromPath("/kolegi/m-1")).toBe("m-1");
    expect(colleagueIdFromPath("/kolegi/m-1/")).toBe("m-1");
    expect(colleagueIdFromPath(colleaguePath("а б"))).toBe("а б");
  });

  it("друг адрес не е колега", () => {
    expect(colleagueIdFromPath("/")).toBeUndefined();
    expect(colleagueIdFromPath("/kolegi/")).toBeUndefined();
    expect(colleagueIdFromPath("/kolegi/m-1/panel")).toBeUndefined();
    expect(colleagueIdFromPath("/komponenti")).toBeUndefined();
  });
});

describe("ColleagueList", () => {
  it("показва колегите с връзка към екрана на всеки", async () => {
    render(
      <ColleagueList
        load={async () => [{ id: "m-1", name: "Треньор", description: "Следи тренировките ти." }]}
      />,
    );
    const link = await screen.findByRole("link", { name: "Треньор" });
    expect(link.getAttribute("href")).toBe("/kolegi/m-1");
    expect(link.getAttribute("title")).toBe("Следи тренировките ти.");
    expect(screen.getByRole("navigation", { name: "Колеги" })).toBeDefined();
    // Под колегата е отделният му чат (#172): без разговори е линк към него (#210).
    fireEvent.click(screen.getByRole("button", { name: "Разговори с Треньор" }));
    expect(screen.getByRole("link", { name: "Чат с Треньор" }).getAttribute("href")).toBe(
      "/kolegi/m-1?chat",
    );
  });

  it("без колеги не показва нищо", async () => {
    const { container } = render(<ColleagueList load={async () => []} />);
    await Promise.resolve();
    expect(container.textContent).toBe("");
  });
});

describe("ColleagueScreen", () => {
  it("показва панела в iframe само с allow-scripts", async () => {
    render(
      <ColleagueScreen
        moduleId="m-1"
        load={async () => trainer({ status: "ready", key: "abc" })}
      />,
    );
    const frame = (await screen.findByTitle("Панел на Треньор")) as HTMLIFrameElement;

    // Без allow-same-origin: кодът в панела няма достъп до нищо на приложението.
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toBe("/api/modules/m-1/panel?k=abc");
    expect(frame.hasAttribute("allow")).toBe(false);
    expect(screen.getByRole("heading", { name: "Треньор" })).toBeDefined();
    // Приложението слуша за нови записи на точно този колега. Потокът се отваря в effect
    // след показването на iframe, затова тестът го чака.
    await waitFor(() =>
      expect(sources).toEqual([{ url: "/api/modules/m-1/events", closed: false }]),
    );
  });

  it("при затваряне на екрана спира да слуша за записи", async () => {
    const view = render(
      <ColleagueScreen
        moduleId="m-1"
        load={async () => trainer({ status: "ready", key: "abc" })}
      />,
    );
    await screen.findByTitle("Панел на Треньор");
    view.unmount();
    expect(sources).toEqual([{ url: "/api/modules/m-1/events", closed: true }]);
  });

  it("колега без панел: казва го и не отваря iframe", async () => {
    render(<ColleagueScreen moduleId="m-1" load={async () => trainer({ status: "none" })} />);
    expect(await screen.findByText("Този колега още няма панел.")).toBeDefined();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("панел, който не се събира: показва грешката като текст", async () => {
    render(
      <ColleagueScreen
        moduleId="m-1"
        load={async () =>
          trainer({ status: "error", message: "panel.tsx(2,9): error TS2322: <b>не</b>" })
        }
      />,
    );
    const details = await screen.findByTestId("panel-error");
    expect(details.textContent).toBe("panel.tsx(2,9): error TS2322: <b>не</b>");
    expect(details.querySelector("b")).toBeNull();
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("непознат колега и паднала заявка имат свое съобщение", async () => {
    const missing = render(<ColleagueScreen moduleId="x" load={async () => undefined} />);
    expect(await screen.findByText("Няма такъв колега.")).toBeDefined();
    missing.unmount();

    render(<ColleagueScreen moduleId="x" load={() => Promise.reject(new Error("няма връзка"))} />);
    expect(await screen.findByText("Не успях да заредя колегата. Опитай пак.")).toBeDefined();
  });
});

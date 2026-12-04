import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Home } from "@/features/home/Home";
import { Settings } from "@/features/settings/Settings";
import { SettingsScreen } from "@/features/settings/SettingsScreen";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";

afterEach(cleanup);

const quietApi: ChatApi = {
  load: async () => [],
  send: async () => {},
  retry: async () => {},
  startNew: async () => {},
};

/** Нивата на заглавията в реда им на страницата. */
function levels(): number[] {
  return screen.getAllByRole("heading").map((heading) => Number(heading.tagName.slice(1)));
}

function expectNoSkippedLevel(found: number[]) {
  for (const [index, level] of found.entries()) {
    const before = Math.max(0, ...found.slice(0, index));
    expect(level, `h${level} след най-много h${before}`).toBeLessThanOrEqual(before + 1);
  }
}

/** Заглавията на страниците не прескачат ниво (#90). */
describe("нива на заглавията", () => {
  it("началната страница: h1, после h2 (картата „Състояние“)", async () => {
    render(<Home api={quietApi} loadColleagues={async () => []} />);
    await screen.findByText(t.health.title);
    expect(levels()[0]).toBe(1);
    expectNoSkippedLevel(levels());
  });

  it("настройките: h1 „Настройки“, после секции h2", async () => {
    render(<Settings />);
    await screen.findByRole("heading", { level: 1, name: t.settings.title });
    expectNoSkippedLevel(levels());
  });
});

describe("екранът с настройки (#179)", () => {
  it("има менюто вляво и не отбелязва началото като текущо", async () => {
    render(<SettingsScreen loadColleagues={async () => []} />);
    expect(screen.getByRole("complementary", { name: t.layout.menu })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: t.chat.kolegaName }).getAttribute("aria-current"),
    ).toBeNull();
    expect(screen.getByRole("link", { name: t.settings.link }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.queryByRole("link", { name: "Към чата" })).toBeNull();
  });
});

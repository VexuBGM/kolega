import type { ChatMessage, ModuleDetails } from "@kolega/shared";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import { type ChatApi, createChatApi } from "@/lib/chat-api";
import {
  ColleagueChatScreen,
  colleagueChatIdFromPath,
  colleagueChatPath,
} from "./ColleagueChatScreen";
import { colleagueIdFromPath } from "./ColleagueList";
import { ColleagueScreen } from "./ColleagueScreen";

afterEach(cleanup);

const trainer: ModuleDetails = {
  id: "m-1",
  name: "Треньор",
  description: "Следи тренировките ти.",
  panel: { status: "none" },
};

/** Отделният чат на колегата (#67). */
describe("отделният чат на колегата", () => {
  it("има свой адрес, различен от панела", () => {
    expect(colleagueChatPath("m-1")).toBe("/kolegi/m-1/chat");
    expect(colleagueChatIdFromPath("/kolegi/m-1/chat")).toBe("m-1");
    expect(colleagueChatIdFromPath(colleagueChatPath("а б"))).toBe("а б");
    expect(colleagueChatIdFromPath("/kolegi/m-1")).toBeUndefined();
    expect(colleagueIdFromPath("/kolegi/m-1/chat")).toBeUndefined();
  });

  it("няма вход от заглавната лента на екрана с панела (#149)", async () => {
    render(<ColleagueScreen moduleId="m-1" load={async () => trainer} />);
    const heading = await screen.findByRole("heading", { name: "Треньор" });
    expect(screen.queryByRole("link", { name: /Отвори чата с/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Чат" })).toBeNull();
    const header = heading.closest("header");
    expect(header?.querySelector('a[href="/kolegi/m-1/chat"]')).toBeNull();
  });

  it("говори със сървъра по адреса на колегата, не по главния", async () => {
    const urls: string[] = [];
    const api = createChatApi(async (input) => {
      urls.push(input);
      return Response.json({ messages: [] });
    }, "/api/chat/kolegi/m-1");
    await api.load();
    expect(urls).toEqual(["/api/chat/kolegi/m-1"]);
  });

  it("показва само своите съобщения", async () => {
    const own: ChatMessage = {
      id: 7,
      role: "assistant",
      text: "Тук сме само двамата.",
      colleague: { id: "m-1", name: "Треньор" },
      createdAt: "2026-12-01T20:00:00.000Z",
    };
    const api: ChatApi = {
      load: async () => [own],
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
    render(<ColleagueChatScreen moduleId="m-1" load={async () => trainer} api={api} />);

    expect(await screen.findByText("Тук сме само двамата.")).toBeTruthy();
    expect(
      await screen.findByRole("heading", { name: t.colleagues.chatTitle("Треньор") }),
    ).toBeTruthy();
    // Към панела и към другите колеги води менюто (#172).
    expect(screen.getByRole("button", { name: t.layout.openMenu })).toBeTruthy();
    expect(screen.getByRole("complementary", { name: t.layout.menu })).toBeTruthy();
  });
});

describe("чат на колега, когото го няма (#178)", () => {
  it("казва ясно, че такъв колега няма, и не показва чата", async () => {
    const api: ChatApi = {
      load: async () => [],
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
    render(<ColleagueChatScreen moduleId="няма" load={async () => undefined} api={api} />);
    expect(
      await screen.findByRole("heading", { level: 1, name: t.colleagues.missing }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("heading", { name: t.colleagues.chatTitle(t.colleagues.title) }),
    ).toBeNull();
    expect(screen.queryByRole("textbox", { name: t.chat.inputLabel })).toBeNull();
  });
});

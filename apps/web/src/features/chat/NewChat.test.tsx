import type { ChatMessage, ChatStreamEvent, ModuleDetails } from "@kolega/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ColleagueChatScreen } from "@/features/colleagues/ColleagueChatScreen";
import { Screen } from "@/features/layout/Screen";
import { t } from "@/i18n/bg";
import { type ChatApi, createChatApi } from "@/lib/chat-api";

afterEach(cleanup);

const trainer: ModuleDetails = {
  id: "m-1",
  name: "Треньор",
  description: "Следи тренировките ти.",
  panel: { status: "none" },
};

const old: ChatMessage = {
  id: 1,
  role: "assistant",
  text: "Старо съобщение.",
  colleague: null,
  createdAt: "2026-12-02T08:00:00.000Z",
};

/** Сървър на ужким: след „Нов разговор“ връща празен чат. */
function fakeServer() {
  const state = { messages: [old], started: 0 };
  const api: ChatApi = {
    load: async () => state.messages,
    send: async () => {},
    retry: async () => {},
    startNew: async () => {
      state.started += 1;
      state.messages = [];
    },
  };
  return { api, state };
}

/** „Нов разговор“ (#180). */
describe("нов разговор", () => {
  it("праща заявката на адреса на чата", async () => {
    const calls: { url: string; method: string | undefined }[] = [];
    const api = createChatApi(async (input, init) => {
      calls.push({ url: input, method: init?.method });
      return Response.json({ messages: [] });
    }, "/api/chat/kolegi/m-1");
    await api.startNew();
    expect(calls).toEqual([{ url: "/api/chat/kolegi/m-1/new", method: "POST" }]);
  });

  it("в чата на колега: бутонът изчиства разговора", async () => {
    const { api, state } = fakeServer();
    render(<ColleagueChatScreen moduleId="m-1" load={async () => trainer} api={api} />);
    expect(await screen.findByText("Старо съобщение.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: t.chat.newChat }));

    await waitFor(() => expect(screen.queryByText("Старо съобщение.")).toBeNull());
    expect(state.started).toBe(1);
    expect(screen.getByRole("textbox", { name: t.chat.inputLabel })).toBeTruthy();
  });

  it("в чата с KOLEGA: бутонът е в заглавието на чата", async () => {
    const { api, state } = fakeServer();
    render(
      <Screen api={api} loadColleagues={async () => []}>
        {() => null}
      </Screen>,
    );
    const dock = screen.getByTestId("chat-dock");
    expect(await within(dock).findByText("Старо съобщение.")).toBeTruthy();

    fireEvent.click(within(dock).getByRole("button", { name: t.chat.newChat }));

    await waitFor(() => expect(within(dock).queryByText("Старо съобщение.")).toBeNull());
    expect(state.started).toBe(1);
  });

  it("не работи, докато чатът чака отговор", async () => {
    let finish: (() => void) | undefined;
    const api: ChatApi = {
      load: async () => [old],
      send: (_text, onEvent: (event: ChatStreamEvent) => void) =>
        new Promise<void>((resolve) => {
          finish = () => {
            onEvent({ type: "error" });
            resolve();
          };
        }),
      retry: async () => {},
      startNew: async () => {},
    };
    render(<ColleagueChatScreen moduleId="m-1" load={async () => trainer} api={api} />);
    await screen.findByText("Старо съобщение.");
    const button = screen.getByRole("button", { name: t.chat.newChat }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.change(screen.getByRole("textbox", { name: t.chat.inputLabel }), {
      target: { value: "здрасти" },
    });
    fireEvent.click(screen.getByRole("button", { name: t.composer.send }));
    await waitFor(() => expect(button.disabled).toBe(true));

    finish?.();
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("при грешка казва, а разговорът остава", async () => {
    const api: ChatApi = {
      ...fakeServer().api,
      startNew: () => Promise.reject(new Error("няма връзка")),
    };
    render(<ColleagueChatScreen moduleId="m-1" load={async () => trainer} api={api} />);
    await screen.findByText("Старо съобщение.");

    fireEvent.click(screen.getByRole("button", { name: t.chat.newChat }));

    expect((await screen.findByRole("alert")).textContent).toBe(t.chat.newChatFailed);
    expect(screen.getByText("Старо съобщение.")).toBeTruthy();
  });
});

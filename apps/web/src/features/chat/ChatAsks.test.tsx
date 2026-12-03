import type { ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import { Chat } from "./Chat";

afterEach(cleanup);

const coach = { id: "m-1", name: "Треньор" };
const at = "2026-12-01T20:00:00.000Z";

function lines() {
  return screen.queryAllByTestId("chat-asked").map((element) => element.textContent);
}

describe("въпрос към колега в чата", () => {
  it("редът „Треньор попита Организатор“ се вижда, докато се пише, и остава след отговора", async () => {
    let emit: (event: ChatStreamEvent) => void = () => {};
    let finish: () => void = () => {};
    const api: ChatApi = {
      load: async () => [],
      send: (_text, onEvent) =>
        new Promise<void>((resolve) => {
          emit = (event) => act(() => onEvent(event));
          finish = resolve;
        }),
      retry: async () => {},
      startNew: async () => {},
    };
    render(<Chat api={api} />);
    const input = await screen.findByRole("textbox", { name: t.chat.inputLabel });
    fireEvent.change(input, { target: { value: "кога да тренирам" } });
    fireEvent.click(screen.getByRole("button", { name: t.composer.send }));
    await waitFor(() => expect(emit).not.toBe(undefined));

    emit({
      type: "user-message",
      message: { id: 1, role: "user", text: "кога да тренирам", createdAt: at },
    });
    emit({ type: "asked", ask: { from: "Треньор", to: "Организатор" } });

    expect(lines()).toEqual(["Треньор попита Организатор"]);

    const reply: ChatMessage = {
      id: 2,
      role: "assistant",
      text: "В сряда вечер.",
      colleague: coach,
      asks: [{ from: "Треньор", to: "Организатор" }],
      createdAt: at,
    };
    emit({ type: "done", message: reply });
    await act(async () => finish());

    expect(lines()).toEqual(["Треньор попита Организатор"]);
    expect(screen.getByText("В сряда вечер.")).toBeTruthy();
  });

  it("след презареждане KOLEGA показва кои колеги е попитал над общия отговор", async () => {
    const api: ChatApi = {
      load: async () => [
        { id: 1, role: "user", text: "как върви седмицата ми", createdAt: at },
        {
          id: 2,
          role: "assistant",
          text: "Върви добре.",
          colleague: null,
          asks: [
            { from: "KOLEGA", to: "Треньор" },
            { from: "KOLEGA", to: "Финанси" },
          ],
          createdAt: at,
        },
      ],
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };

    render(<Chat api={api} />);

    await waitFor(() =>
      expect(lines()).toEqual(["KOLEGA попита Треньор", "KOLEGA попита Финанси"]),
    );
  });
});

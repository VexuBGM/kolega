import type { ChatMessage, ChatStreamEvent, ModuleSummary } from "@kolega/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColleagueScreen } from "@/features/colleagues/ColleagueScreen";
import { Home } from "@/features/home/Home";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import { followHandoff, watchLast } from "./chat-links";
import { CHAT_WIDTH, clampChatWidth, readChatWidth, saveChatWidth } from "./chat-width";
import { Screen } from "./Screen";

beforeEach(() => {
  localStorage.clear();
  // Екранът на колегата слуша за нови записи. Тук не е нужно.
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener() {}
      close() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let nextId = 1;
function message(
  role: ChatMessage["role"],
  text: string,
  colleague?: ChatMessage["colleague"],
): ChatMessage {
  nextId += 1;
  return { id: nextId, role, text, colleague, createdAt: "2026-12-02T08:00:00.000Z" };
}

const trainer = { id: "m-1", name: "Треньор" };
const modules: ModuleSummary[] = [
  { id: "m-1", name: "Треньор", description: "Следи тренировките ти." },
  { id: "m-2", name: "Финанси", description: "Разходи и бюджет." },
];

/** Сървър, който веднага отговаря с дадените събития. */
function replyingApi(history: ChatMessage[], events: ChatStreamEvent[]): ChatApi {
  const play = async (onEvent: (event: ChatStreamEvent) => void) => {
    for (const event of events) {
      onEvent(event);
    }
  };
  return {
    load: async () => history,
    send: (_text, onEvent) => play(onEvent),
    retry: play,
    startNew: async () => {},
  };
}

describe("предаване от чата с KOLEGA (#72)", () => {
  const handedOff: ChatStreamEvent[] = [
    { type: "user-message", message: message("user", "Искам да запиша бягане.") },
    { type: "writer", colleague: null },
    { type: "message", message: message("assistant", "Предавам на Треньора.") },
    { type: "done", message: message("assistant", "Колко км бяга?", trainer) },
  ];

  it("отговор на колега в чата с KOLEGA води при този колега", async () => {
    const go = vi.fn();
    const api = followHandoff(replyingApi([], handedOff), undefined, go);
    await api.send("Искам да запиша бягане.", () => {});
    expect(go).toHaveBeenCalledWith("m-1");
  });

  it("води чак след края на отговора, за да не прекъсне записването му", async () => {
    const order: string[] = [];
    const api = followHandoff(replyingApi([], handedOff), undefined, () => order.push("go"));
    await api.send("x", (event) => order.push(event.type));
    expect(order).toEqual(["user-message", "writer", "message", "done", "go"]);
  });

  it("при отговор на същия колега или на KOLEGA остава на място", async () => {
    const go = vi.fn();
    await followHandoff(replyingApi([], handedOff), "m-1", go).send("x", () => {});
    await followHandoff(
      replyingApi([], [{ type: "done", message: message("assistant", "Тук съм.") }]),
      undefined,
      go,
    ).retry(() => {});
    expect(go).not.toHaveBeenCalled();
  });

  it("при отговор на строителя остава на място: той няма свой екран", async () => {
    const go = vi.fn();
    const building: ChatStreamEvent[] = [
      {
        type: "done",
        message: message("assistant", "Какво ще следиш?", { id: "builder", name: "Строител" }),
      },
    ];
    await followHandoff(replyingApi([], building), undefined, go).send("x", () => {});
    await followHandoff(replyingApi([], building), "m-1", go).send("x", () => {});
    expect(go).not.toHaveBeenCalled();
  });

  it("лентата знае последното съобщение: от историята и от новите отговори", async () => {
    const seen: (string | undefined)[] = [];
    const api = watchLast(replyingApi([message("assistant", "Здравей!")], handedOff), (last) =>
      seen.push(last?.text),
    );
    await api.load();
    await api.send("x", () => {});
    expect(seen).toEqual([
      "Здравей!",
      "Искам да запиша бягане.",
      "Предавам на Треньора.",
      "Колко км бяга?",
    ]);
  });
});

describe("ширината на чата (#72)", () => {
  it("е между 300 и 640 px", () => {
    expect(CHAT_WIDTH.min).toBe(300);
    expect(CHAT_WIDTH.max).toBe(640);
    expect(clampChatWidth(120)).toBe(300);
    expect(clampChatWidth(900)).toBe(640);
    expect(clampChatWidth(421.6)).toBe(422);
  });

  it("се помни след презареждане", () => {
    expect(readChatWidth()).toBe(CHAT_WIDTH.initial);
    saveChatWidth(512);
    expect(readChatWidth()).toBe(512);
    // Повредена или стара стойност не чупи екрана.
    localStorage.setItem("kolega-chat-width", "много");
    expect(readChatWidth()).toBe(CHAT_WIDTH.initial);
    localStorage.setItem("kolega-chat-width", "9000");
    expect(readChatWidth()).toBe(640);
  });
});

describe("Screen: панелът отпред, чатът закачен (#72)", () => {
  const history = [message("assistant", "Здравей!"), message("user", "Как съм тази седмица?")];
  const quietApi: ChatApi = {
    load: async () => [...history, message("assistant", "Добре си, 18 км.", trainer)],
    send: async () => {},
    retry: async () => {},
    startNew: async () => {},
  };

  function renderScreen() {
    return render(
      <Screen colleague={trainer} api={quietApi} loadColleagues={async () => modules}>
        {({ menu }) => (
          <>
            <header>{menu.button}</header>
            <p>Панелът</p>
          </>
        )}
      </Screen>,
    );
  }

  it("лентата долу показва последното съобщение и кой го е написал", async () => {
    renderScreen();
    const bar = screen.getByRole("button", { name: new RegExp(t.layout.openChat) });
    await waitFor(() => expect(bar.textContent).toContain("Добре си, 18 км."));
    expect(bar.textContent).toContain("Треньор");
  });

  it("чуждото последно съобщение е с името на автора отпред", async () => {
    render(
      <Screen api={{ ...quietApi, load: async () => history }} loadColleagues={async () => []}>
        {() => null}
      </Screen>,
    );
    const bar = screen.getByRole("button", { name: new RegExp(t.layout.openChat) });
    await waitFor(() => expect(bar.textContent).toContain(`${t.layout.you}: Как съм`));
    expect(bar.textContent).toContain(t.chat.kolegaName);
  });

  it("на екрана на един колега лентата носи името на истинския автор на отговора (#198)", async () => {
    const finance = { id: "m-2", name: "Финанси" };
    render(
      <Screen
        colleague={trainer}
        api={{
          ...quietApi,
          load: async () => [message("assistant", "Лимитът е 400 лв.", finance)],
        }}
        loadColleagues={async () => modules}
      >
        {() => null}
      </Screen>,
    );
    const bar = screen.getByRole("button", { name: new RegExp(t.layout.openChat) });
    await waitFor(() => expect(bar.textContent).toContain("Лимитът е 400 лв."));
    expect(bar.textContent).toContain("Финанси");
    expect(bar.textContent).not.toContain("Треньор");
  });

  it("докосване на лентата вдига чата като лист, а затварянето го сваля", async () => {
    renderScreen();
    const dock = screen.getByTestId("chat-dock");
    expect(dock.dataset.open).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: new RegExp(t.layout.openChat) }));
    expect(dock.dataset.open).toBe("true");
    // Листът не покрива целия екран.
    expect(dock.className).toContain("h-6/7");
    expect(screen.getByText("Панелът")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: t.layout.closeChat }));
    expect(dock.dataset.open).toBe("false");
    // Панелът не се зарежда наново: същият елемент е на мястото си.
    expect(screen.getByText("Панелът")).toBeDefined();
  });

  it("Escape сваля листа", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(t.layout.openChat) }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("chat-dock").dataset.open).toBe("false");
  });

  it("границата се мести и с клавиатурата, а ширината се запомня", () => {
    renderScreen();
    const grip = screen.getByRole("separator", { name: t.layout.resize });
    expect(grip.getAttribute("aria-valuenow")).toBe(String(CHAT_WIDTH.initial));
    fireEvent.keyDown(grip, { key: "ArrowLeft" });
    expect(grip.getAttribute("aria-valuenow")).toBe(String(CHAT_WIDTH.initial + CHAT_WIDTH.step));
    expect(readChatWidth()).toBe(CHAT_WIDTH.initial + CHAT_WIDTH.step);
    fireEvent.keyDown(grip, { key: "End" });
    expect(readChatWidth()).toBe(CHAT_WIDTH.max);
  });

  it("ширината на чата идва от запомненото", () => {
    saveChatWidth(444);
    renderScreen();
    const dock = screen.getByTestId("chat-dock");
    expect(dock.style.getPropertyValue("--chat-w")).toBe("444px");
  });

  it("менюто води към KOLEGA, към всеки колега и към отделния му чат (#172)", async () => {
    renderScreen();
    const menu = screen.getByRole("complementary", { name: t.layout.menu });
    const kolega = within(menu).getByRole("link", { name: t.chat.kolegaName });
    expect(kolega.getAttribute("href")).toBe("/");
    const nav = await within(menu).findByRole("navigation", { name: t.colleagues.title });
    expect(within(nav).getByRole("link", { name: "Финанси" }).getAttribute("href")).toBe(
      "/kolegi/m-2",
    );
    expect(
      within(nav)
        .getByRole("link", { name: t.colleagues.chatTitle("Финанси") })
        .getAttribute("href"),
    ).toBe("/kolegi/m-2/chat");
    expect(within(nav).getByRole("link", { name: "Треньор" }).getAttribute("aria-current")).toBe(
      "page",
    );
    // Логото е знакът „к●лега“, а за екранни четци е „KOLEGA“.
    const logo = within(menu).getByRole("img", { name: t.chat.kolegaName });
    expect(logo.querySelector("svg")).not.toBeNull();
    // Линкът към настройките (#59) е долу в менюто.
    expect(within(menu).getByRole("link", { name: t.settings.link }).getAttribute("href")).toBe(
      "/nastroiki",
    );
  });

  it("на лаптоп менюто започва затворено, отваря се с иконката и помни избора (#172)", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    renderScreen();
    const menu = screen.getByRole("complementary", { name: t.layout.menu });
    const open = screen.getByRole("button", { name: t.layout.openMenu });
    expect(menu.className).toContain("lg:hidden");
    expect(open.className).not.toContain("lg:hidden");
    fireEvent.click(open);
    expect(menu.className).toContain("lg:flex");
    // Докато менюто е отворено, иконката за отваряне се крие.
    expect(open.className).toContain("lg:hidden");
    expect(localStorage.getItem("kolega.menu.open")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: t.layout.closeMenu }));
    expect(menu.className).toContain("lg:hidden");
    expect(localStorage.getItem("kolega.menu.open")).toBeNull();
  });

  it("на телефон менюто излиза върху екрана и се затваря с Escape (#172)", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    renderScreen();
    const menu = screen.getByRole("complementary", { name: t.layout.menu });
    expect(menu.dataset.open).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: t.layout.openMenu }));
    expect(menu.dataset.open).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(menu.dataset.open).toBe("false");
    // Затварянето на телефон не се помни за лаптопа.
    expect(localStorage.getItem("kolega.menu.open")).toBeNull();
  });
});

describe("Home: началният екран (#72)", () => {
  const api: ChatApi = {
    load: async () => [],
    send: async () => {},
    retry: async () => {},
    startNew: async () => {},
  };

  it("има карта за всеки колега, която води към екрана му, и карта „Нов колега“", async () => {
    render(<Home api={api} loadColleagues={async () => modules} />);
    const cards = await screen.findByRole("list", { name: t.colleagues.title });
    const links = await waitFor(() => {
      const found = cards.querySelectorAll("a");
      expect(found).toHaveLength(2);
      return found;
    });
    expect([...links].map((link) => link.getAttribute("href"))).toEqual([
      "/kolegi/m-1",
      "/kolegi/m-2",
    ]);
    expect(links[0]?.textContent).toContain("Следи тренировките ти.");
    expect(screen.getByRole("button", { name: new RegExp(t.home.newColleague) })).toBeDefined();
  });

  it("„Нов колега“ отваря чата с KOLEGA и слага курсора в полето", async () => {
    render(<Home api={api} loadColleagues={async () => []} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: new RegExp(t.home.newColleague) }));
    });
    expect(screen.getByTestId("chat-dock").dataset.open).toBe("true");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: t.chat.inputLabel })),
    );
  });
});

describe("ColleagueScreen: обратно към KOLEGA (#72)", () => {
  it("иконката горе отваря менюто, а в него KOLEGA води към началото", async () => {
    const api: ChatApi = {
      load: async () => [],
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
    render(
      <ColleagueScreen
        moduleId="m-1"
        api={api}
        loadColleagues={async () => modules}
        load={async () => ({ ...modules[0], panel: { status: "none" } }) as never}
      />,
    );
    const header = (await screen.findByRole("heading", { name: "Треньор" })).closest("header");
    expect(
      within(header as HTMLElement).getByRole("button", { name: t.layout.openMenu }),
    ).toBeDefined();
    const menu = screen.getByRole("complementary", { name: t.layout.menu });
    expect(within(menu).getByRole("link", { name: t.chat.kolegaName }).getAttribute("href")).toBe(
      "/",
    );
    expect(await screen.findByText(t.panel.none)).toBeDefined();
  });
});

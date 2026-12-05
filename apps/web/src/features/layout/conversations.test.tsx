import type { ChatConversation, ModuleSummary } from "@kolega/shared";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColleagueChatScreen } from "@/features/colleagues/ColleagueChatScreen";
import type { OpenConversation } from "@/features/colleagues/ColleagueList";
import { ConversationsScreen } from "@/features/colleagues/ConversationsScreen";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import { createChatApi } from "@/lib/chat-api";
import {
  awaitsTitle,
  conversationLabel,
  conversationWhen,
  useConversations,
} from "@/lib/conversations";
import { MenuShell } from "./Menu";
import { Screen } from "./Screen";

const modules: ModuleSummary[] = [
  { id: "m-1", name: "Треньор", description: "Следи тренировките ти." },
  { id: "m-2", name: "Финанси", description: "Пази сметка на разходите ти." },
];

let next = 1;
function conversation(
  chat: string | null,
  title: string | null,
  extra: Partial<ChatConversation> = {},
): ChatConversation {
  const id = next++;
  return {
    id,
    chat,
    title,
    preview: `Първото съобщение ${id}`,
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    current: false,
    ...extra,
  };
}

/** Разговорите от прототипа: 5 при KOLEGA и 6 при Треньора, най-новите отпред. */
function sample() {
  next = 1;
  const kolega = [
    conversation(null, "Нов колега: Вода", { current: true }),
    conversation(null, null, { preview: "Какво можеш да правиш?" }),
    conversation(null, "Нов колега: Организатор"),
    conversation(null, "Стар разговор 1"),
    conversation(null, "Стар разговор 2"),
  ];
  const coach = [
    conversation("m-1", "Седмична тренировка", { current: true }),
    conversation("m-1", "План за бягане до май"),
    conversation("m-1", "Контузия на коляното"),
    conversation("m-1", "Темпо и пулс"),
    conversation("m-1", "Маратонки за асфалт"),
    conversation("m-1", "Първа тренировка"),
  ];
  return { kolega, coach, all: [...kolega, ...coach] };
}

function renderMenu(list: ChatConversation[], open?: OpenConversation) {
  return render(
    <MenuShell
      load={async () => modules}
      loadConversations={async () => list}
      {...(open ? { conversation: open } : {})}
    >
      {() => null}
    </MenuShell>,
  );
}

const menu = () => screen.getByRole("complementary", { name: t.layout.menu });
const group = (name: string) =>
  within(menu()).getByRole("list", { name: t.conversations.toggle(name) });

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("разговорите в менюто (#210)", () => {
  it("под KOLEGA са последните 3 разговора и „Всички (N)“ към пълния списък", async () => {
    const { all } = sample();
    renderMenu(all);
    await waitFor(() => within(group("KOLEGA")).getByText("Нов колега: Вода"));
    const links = within(group("KOLEGA")).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Нов колега: Вода",
      // Без заглавие се вижда началото на първото съобщение.
      "Какво можеш да правиш?",
      "Нов колега: Организатор",
      t.conversations.all(5),
    ]);
    // Текущият разговор се отваря без номер, старият с номер.
    expect(links[0]?.getAttribute("href")).toBe("/?chat");
    expect(links[1]?.getAttribute("href")).toBe("/?razgovor=2");
    expect(links[3]?.getAttribute("href")).toBe("/razgovori");
  });

  it("стрелката разгъва и свива колегата, а изборът се помни", async () => {
    const { all } = sample();
    const { unmount } = renderMenu(all);
    const toggle = await within(menu()).findByRole("button", {
      name: t.conversations.toggle("Треньор"),
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(
      within(menu()).queryByRole("list", { name: t.conversations.toggle("Треньор") }),
    ).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const coach = within(group("Треньор")).getAllByRole("link");
    expect(coach.map((link) => link.textContent)).toEqual([
      "Седмична тренировка",
      "План за бягане до май",
      "Контузия на коляното",
      "Темпо и пулс",
      t.conversations.all(6),
    ]);
    expect(coach[1]?.getAttribute("href")).toBe("/kolegi/m-1?razgovor=7");
    expect(coach[4]?.getAttribute("href")).toBe("/kolegi/m-1/razgovori");

    // Свиване на KOLEGA също се помни.
    fireEvent.click(within(menu()).getByRole("button", { name: t.conversations.toggle("KOLEGA") }));
    unmount();
    renderMenu(all);
    await within(menu()).findByRole("list", { name: t.conversations.toggle("Треньор") });
    expect(
      within(menu()).queryByRole("list", { name: t.conversations.toggle("KOLEGA") }),
    ).toBeNull();
  });

  it("отвореният разговор е отбелязан: текущият без номер, старият по номера", async () => {
    const { all, coach } = sample();
    localStorage.setItem("kolega.menu.expanded", JSON.stringify(["", "m-1"]));
    const { unmount } = renderMenu(all, { chat: "m-1", id: null });
    const current = await within(menu()).findByRole("link", { name: "Седмична тренировка" });
    expect(current.getAttribute("aria-current")).toBe("true");
    // Текущият разговор на KOLEGA не е отворен: отворен е чатът на Треньора.
    expect(
      within(group("KOLEGA"))
        .getByRole("link", { name: "Нов колега: Вода" })
        .getAttribute("aria-current"),
    ).toBeNull();
    unmount();

    renderMenu(all, { chat: "m-1", id: coach[2]?.id as number });
    const old = await within(menu()).findByRole("link", { name: "Контузия на коляното" });
    expect(old.getAttribute("aria-current")).toBe("true");
    expect(
      within(menu())
        .getByRole("link", { name: "Седмична тренировка" })
        .getAttribute("aria-current"),
    ).toBeNull();
  });

  it("колега без разговори има линк към чата си", async () => {
    localStorage.setItem("kolega.menu.expanded", JSON.stringify(["m-2"]));
    renderMenu([]);
    const link = await within(menu()).findByRole("link", {
      name: t.colleagues.chatTitle("Финанси"),
    });
    expect(link.getAttribute("href")).toBe("/kolegi/m-2?chat");
    expect(within(menu()).queryByText(t.conversations.all(0))).toBeNull();
  });
});

/** Показва заглавията от списъка: така се вижда кога заглавието е дошло. */
const RETRY = [5, 5, 5];
function Titles(props: { load: () => Promise<ChatConversation[]> }) {
  const list = useConversations(props.load, RETRY);
  return (
    <p data-testid="titles">{Array.isArray(list) ? list.map(conversationLabel).join("|") : ""}</p>
  );
}

describe("заглавието идва след отговора (#210)", () => {
  it("докато нов разговор е без заглавие, списъкът се пита пак и заглавието се появява", async () => {
    const fresh = (title: string | null) => [
      conversation(null, title, { preview: "Сметки за ток", updatedAt: new Date().toISOString() }),
    ];
    const load = vi
      .fn<() => Promise<ChatConversation[]>>()
      .mockResolvedValueOnce(fresh(null))
      .mockResolvedValueOnce(fresh(null))
      .mockResolvedValue(fresh("Сметките за ток"));
    render(<Titles load={load} />);
    await waitFor(() => expect(screen.getByTestId("titles").textContent).toBe("Сметките за ток"));
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("пита пак само за току-що писан разговор без заглавие", () => {
    const now = new Date(2026, 11, 4, 12, 0);
    const at = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();
    expect(awaitsTitle([conversation(null, null, { updatedAt: at(5) })], now.getTime())).toBe(true);
    // Стар разговор без заглавие (например от migration) не чака заглавие.
    expect(awaitsTitle([conversation(null, null, { updatedAt: at(600) })], now.getTime())).toBe(
      false,
    );
    expect(awaitsTitle([conversation(null, "Готово", { updatedAt: at(5) })], now.getTime())).toBe(
      false,
    );
  });
});

describe("грешка при зареждането (#210)", () => {
  it("менюто и списъкът казват, че разговорите не са дошли, а не че ги няма", async () => {
    render(
      <ConversationsScreen
        chat={null}
        loadColleagues={async () => modules}
        loadConversations={() => Promise.reject(new Error("няма връзка"))}
      />,
    );
    expect((await screen.findByRole("alert")).textContent).toBe(t.conversations.loadFailed);
    expect(within(group("KOLEGA")).getByText(t.conversations.loadFailed)).toBeDefined();
    expect(screen.queryByText(t.conversations.empty)).toBeNull();
  });
});

describe("пълният списък (#210)", () => {
  it("показва заглавията и датите на разговорите на колегата, текущият е „Сега“", async () => {
    const { all } = sample();
    render(
      <ConversationsScreen
        chat="m-1"
        load={async () => ({ ...(modules[0] as ModuleSummary), panel: { status: "none" } })}
        loadColleagues={async () => modules}
        loadConversations={async () => all}
      />,
    );
    const list = await screen.findByRole("list", { name: t.conversations.listTitle("Треньор") });
    const rows = within(list).getAllByRole("link");
    expect(rows).toHaveLength(6);
    expect(rows[0]?.textContent).toBe(`Седмична тренировка${t.conversations.current}`);
    expect(rows[0]?.getAttribute("href")).toBe("/kolegi/m-1?chat");
    expect(rows[5]?.textContent).toBe(
      `Първа тренировка${conversationWhen("2026-12-01T09:00:00.000Z", new Date(), "вчера")}`,
    );
    expect(rows[5]?.getAttribute("href")).toBe("/kolegi/m-1?razgovor=11");
    expect(
      screen.getByRole("heading", { name: t.conversations.listTitle("Треньор") }),
    ).toBeDefined();
  });

  it("датата е часът днес, „вчера“ или денят", () => {
    const now = new Date(2026, 11, 4, 12, 0);
    expect(conversationWhen(new Date(2026, 11, 4, 8, 40).toISOString(), now)).toBe("08:40");
    expect(conversationWhen(new Date(2026, 11, 3, 19, 20).toISOString(), now)).toBe("вчера");
    expect(conversationWhen(new Date(2026, 10, 27, 9, 0).toISOString(), now)).toMatch(/27/);
  });
});

describe("стар разговор (#210)", () => {
  const api: ChatApi = {
    load: async () => [],
    send: async () => {},
    retry: async () => {},
    startNew: async () => {},
  };

  it("под името е заглавието, а над съобщенията е „Разговор от …“ с „Към днешния“", async () => {
    const { all } = sample();
    window.history.replaceState(null, "", "/kolegi/m-1/chat?razgovor=7");
    render(
      <ColleagueChatScreen
        moduleId="m-1"
        api={api}
        load={async () => ({ ...(modules[0] as ModuleSummary), panel: { status: "none" } })}
        loadColleagues={async () => modules}
        loadConversations={async () => all}
      />,
    );
    const note = await screen.findByRole("note");
    expect(note.textContent).toContain(t.conversations.from("1 декември"));
    expect(
      within(note).getByRole("link", { name: t.conversations.toToday }).getAttribute("href"),
    ).toBe("/kolegi/m-1/chat");
    const header = screen.getByRole("banner");
    expect(within(header).getByText("План за бягане до май")).toBeDefined();
  });

  it("в текущия разговор няма ред за стар разговор, а под името е заглавието му", async () => {
    const { all } = sample();
    window.history.replaceState(null, "", "/kolegi/m-1/chat");
    render(
      <ColleagueChatScreen
        moduleId="m-1"
        api={api}
        load={async () => ({ ...(modules[0] as ModuleSummary), panel: { status: "none" } })}
        loadColleagues={async () => modules}
        loadConversations={async () => all}
      />,
    );
    const header = screen.getByRole("banner");
    await within(header).findByText("Седмична тренировка");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("връзката с чата пита за разговора по номер, а „Нов разговор“ е без номер", async () => {
    const urls: string[] = [];
    const fetchImpl = async (input: string) => {
      urls.push(input);
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    };
    const chat = createChatApi(fetchImpl, "/api/chat/kolegi/m-1", 7);
    await chat.load();
    await chat.startNew();
    await chat.retry(() => {}).catch(() => {});
    expect(urls).toEqual([
      "/api/chat/kolegi/m-1?razgovor=7",
      "/api/chat/kolegi/m-1/new",
      "/api/chat/kolegi/m-1/retry?razgovor=7",
    ]);
  });
});

describe("чатът на екрана на колега (#212)", () => {
  it("е чатът на колегата: пита за неговия разговор, а менюто отбелязва разговора под колегата", async () => {
    const { all } = sample();
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      urls.push(input);
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    });
    localStorage.setItem("kolega.menu.expanded", JSON.stringify(["m-1"]));
    window.history.replaceState(null, "", "/kolegi/m-1?razgovor=7");
    render(
      <Screen
        colleague={{ id: "m-1", name: "Треньор" }}
        loadColleagues={async () => modules}
        loadConversations={async () => all}
      >
        {() => null}
      </Screen>,
    );
    await waitFor(() => expect(urls).toContain("/api/chat/kolegi/m-1?razgovor=7"));
    expect(urls.some((url) => url.startsWith("/api/chat?") || url === "/api/chat")).toBe(false);
    const old = await within(menu()).findByRole("link", { name: "План за бягане до май" });
    expect(old.getAttribute("aria-current")).toBe("true");
    expect(old.getAttribute("href")).toBe("/kolegi/m-1?razgovor=7");
    const dock = screen.getByTestId("chat-dock");
    expect(within(dock).getByRole("note").textContent).toContain(t.conversations.toToday);
    expect(within(dock).getByText("План за бягане до май")).toBeDefined();
    vi.unstubAllGlobals();
  });
});

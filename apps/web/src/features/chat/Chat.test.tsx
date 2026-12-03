import type { ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import { Chat } from "./Chat";

afterEach(cleanup);

let nextId = 1;
function message(role: ChatMessage["role"], text: string): ChatMessage {
  nextId += 1;
  return { id: nextId, role, text, createdAt: "2026-12-01T20:00:00.000Z" };
}

const intro = message(
  "assistant",
  "Здравей! Аз съм KOLEGA. Примери: Треньор, Финанси, Организатор.",
);

/** Един отговор на части, който тестът води на ръка. */
type Stream = {
  kind: "send" | "retry";
  text?: string;
  emit(event: ChatStreamEvent): void;
  finish(): Promise<void>;
  fail(): Promise<void>;
};

/** Фалшив сървър: тестът решава кога идва всяко парче от отговора. */
function fakeApi(initial: ChatMessage[]) {
  const streams: Stream[] = [];

  function open(kind: Stream["kind"], text: string | undefined) {
    return (onEvent: (event: ChatStreamEvent) => void) =>
      new Promise<void>((resolve, reject) => {
        streams.push({
          kind,
          text,
          emit: (event) => act(() => onEvent(event)),
          // Изчаква се, за да мине и всичко, което компонентът прави след края на отговора.
          finish: () => act(async () => resolve()),
          fail: () => act(async () => reject(new Error("няма връзка"))),
        });
      });
  }

  const api: ChatApi = {
    load: async () => initial,
    send: (text, onEvent) => open("send", text)(onEvent),
    retry: (onEvent) => open("retry", undefined)(onEvent),
    startNew: async () => {},
  };

  async function stream(index: number): Promise<Stream> {
    await waitFor(() => expect(streams.length).toBeGreaterThan(index));
    return streams[index] as Stream;
  }

  return { api, streams, stream };
}

/** Видимият текст: без украсата, скрита за екранни четци (буквата в кръгчето до името). */
function visibleText(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return copy.textContent;
}

function shown() {
  return screen
    .queryAllByTestId("chat-message")
    .map((element) => [element.getAttribute("data-role"), visibleText(element)]);
}

function input() {
  return screen.getByRole("textbox", { name: t.chat.inputLabel }) as HTMLTextAreaElement;
}

async function write(text: string) {
  await screen.findAllByTestId("chat-message");
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: t.chat.send }));
}

describe("Chat", () => {
  it("показва записания разговор, започващ с представянето на KOLEGA", async () => {
    const { api } = fakeApi([intro, message("user", "Здравей"), message("assistant", "Здрасти!")]);
    render(<Chat api={api} />);

    await screen.findByText("Здрасти!");

    expect(shown()).toEqual([
      ["assistant", `KOLEGA${intro.text}`],
      ["user", "Здравей"],
      ["assistant", "KOLEGAЗдрасти!"],
    ]);
  });

  it("отговорът се появява на части, докато се пише", async () => {
    const { api, stream } = fakeApi([intro]);
    render(<Chat api={api} />);

    await write("Защо небето е синьо?");
    const reply = await stream(0);
    expect(reply.kind).toBe("send");
    expect(reply.text).toBe("Защо небето е синьо?");

    // Съобщението на потребителя се вижда веднага, а полето е празно.
    expect(shown().at(-1)).toEqual(["user", "Защо небето е синьо?"]);
    expect(input().value).toBe("");

    reply.emit({ type: "user-message", message: message("user", "Защо небето е синьо?") });
    reply.emit({ type: "text-delta", text: "Заради " });
    expect(shown().at(-1)).toEqual(["assistant", "KOLEGAЗаради "]);
    expect(screen.getAllByTestId("chat-message").at(-1)?.getAttribute("data-streaming")).toBe(
      "true",
    );

    reply.emit({ type: "text-delta", text: "разсейването" });
    expect(shown().at(-1)).toEqual(["assistant", "KOLEGAЗаради разсейването"]);

    reply.emit({ type: "text-delta", text: " на светлината." });
    reply.emit({
      type: "done",
      message: message("assistant", "Заради разсейването на светлината."),
    });
    await reply.finish();

    expect(shown()).toEqual([
      ["assistant", `KOLEGA${intro.text}`],
      ["user", "Защо небето е синьо?"],
      ["assistant", "KOLEGAЗаради разсейването на светлината."],
    ]);
    expect(screen.getAllByTestId("chat-message").at(-1)?.getAttribute("data-streaming")).toBeNull();
  });

  it("докато KOLEGA пише, не може да се прати второ съобщение", async () => {
    const { api, stream, streams } = fakeApi([intro]);
    render(<Chat api={api} />);

    await write("Първо");
    const reply = await stream(0);
    reply.emit({ type: "user-message", message: message("user", "Първо") });
    reply.emit({ type: "text-delta", text: "Пиша" });
    expect(screen.getByRole("status").textContent).toBe(t.chat.writing);

    fireEvent.change(input(), { target: { value: "Второ" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect((screen.getByRole("button", { name: t.chat.send }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    expect(streams).toHaveLength(1);
    // Написаното не се губи: чака в полето.
    expect(input().value).toBe("Второ");
  });

  it("Enter праща, а Shift+Enter е нов ред", async () => {
    const { api, streams, stream } = fakeApi([intro]);
    render(<Chat api={api} />);
    await screen.findAllByTestId("chat-message");

    fireEvent.change(input(), { target: { value: "Здравей" } });
    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true });
    expect(streams).toHaveLength(0);

    fireEvent.keyDown(input(), { key: "Enter" });
    expect((await stream(0)).text).toBe("Здравей");
  });

  it("празно съобщение не се праща", async () => {
    const { api, streams } = fakeApi([intro]);
    render(<Chat api={api} />);

    await write("   ");

    expect(streams).toHaveLength(0);
  });

  describe("грешка от модела", () => {
    it("показва разбираемо съобщение на български и пази написаното", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("Защо небето е синьо?");
      const reply = await stream(0);
      reply.emit({ type: "user-message", message: message("user", "Защо небето е синьо?") });
      reply.emit({ type: "text-delta", text: "Заради" });
      reply.emit({ type: "error" });
      await reply.finish();

      expect(screen.getByRole("alert").textContent).toContain(t.chat.replyFailed);
      expect(t.chat.replyFailed).toMatch(/[а-я]/);
      // Недовършеният отговор не остава като истински, а въпросът е на мястото си.
      expect(shown()).toEqual([
        ["assistant", `KOLEGA${intro.text}`],
        ["user", "Защо небето е синьо?"],
      ]);
    });

    it("когато моделът се обърка с инструментите си, казва точно това и дава нов опит", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("Запиши тренировка");
      const reply = await stream(0);
      reply.emit({ type: "user-message", message: message("user", "Запиши тренировка") });
      reply.emit({ type: "error", reason: "tool-calls" });
      await reply.finish();

      const alert = screen.getByRole("alert").textContent;
      expect(alert).toContain(t.chat.toolsFailed);
      expect(alert).not.toContain(t.chat.replyFailed);
      expect(t.chat.toolsFailed).toMatch(/инструментите/);
      expect(t.chat.toolsFailed).toMatch(/запазено/);
      expect(shown().at(-1)).toEqual(["user", "Запиши тренировка"]);

      fireEvent.click(screen.getByRole("button", { name: t.chat.retry }));
      expect((await stream(1)).kind).toBe("retry");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("„Опитай пак“ пита отново за същото съобщение, без да го дублира", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("Защо небето е синьо?");
      const failed = await stream(0);
      failed.emit({ type: "user-message", message: message("user", "Защо небето е синьо?") });
      failed.emit({ type: "error" });
      await failed.finish();

      fireEvent.click(screen.getByRole("button", { name: t.chat.retry }));
      const second = await stream(1);
      expect(second.kind).toBe("retry");
      expect(screen.queryByRole("alert")).toBeNull();

      second.emit({ type: "text-delta", text: "Заради разсейването." });
      second.emit({ type: "done", message: message("assistant", "Заради разсейването.") });
      await second.finish();

      expect(shown()).toEqual([
        ["assistant", `KOLEGA${intro.text}`],
        ["user", "Защо небето е синьо?"],
        ["assistant", "KOLEGAЗаради разсейването."],
      ]);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("след презареждане неотговореното съобщение пак може да се прати", async () => {
      const { api, stream } = fakeApi([intro, message("user", "Защо небето е синьо?")]);
      render(<Chat api={api} />);

      expect((await screen.findByRole("alert")).textContent).toContain(t.chat.replyFailed);
      fireEvent.click(screen.getByRole("button", { name: t.chat.retry }));

      expect((await stream(0)).kind).toBe("retry");
    });

    it("прекъсната връзка по средата на отговора също дава „Опитай пак“", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("Здравей");
      const reply = await stream(0);
      reply.emit({ type: "user-message", message: message("user", "Здравей") });
      reply.emit({ type: "text-delta", text: "Здра" });
      await reply.fail();

      expect((await screen.findByRole("alert")).textContent).toContain(t.chat.replyFailed);
      expect(screen.getByRole("button", { name: t.chat.retry })).toBeTruthy();
      expect(shown().at(-1)).toEqual(["user", "Здравей"]);
    });

    it("ако съобщението не стигне до сървъра, остава в полето за нов опит", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("Здравей");
      const reply = await stream(0);
      await reply.fail();

      expect((await screen.findByRole("alert")).textContent).toContain(t.chat.sendFailed);
      expect(input().value).toBe("Здравей");
      expect(shown()).toEqual([["assistant", `KOLEGA${intro.text}`]]);
      expect(screen.queryByRole("button", { name: t.chat.retry })).toBeNull();
    });
  });

  it("ако разговорът не може да се зареди, казва го на български", async () => {
    const api: ChatApi = {
      load: () => Promise.reject(new Error("няма връзка")),
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
    render(<Chat api={api} />);

    expect((await screen.findByRole("alert")).textContent).toContain(t.chat.loadFailed);
  });

  describe("колеги в чата", () => {
    const coach = { id: "модул-1", name: "Треньор" };

    it("над всеки отговор стои името на този, който го е написал", async () => {
      const { api } = fakeApi([
        intro,
        message("user", "днес бягах 5 км"),
        { ...message("assistant", "Записах 5 км."), colleague: coach },
        message("user", "коя е столицата на Франция?"),
        { ...message("assistant", "Париж."), colleague: null },
      ]);
      render(<Chat api={api} />);

      await screen.findByText("Париж.");

      expect(shown()).toEqual([
        ["assistant", `KOLEGA${intro.text}`],
        ["user", "днес бягах 5 км"],
        ["assistant", "ТреньорЗаписах 5 км."],
        ["user", "коя е столицата на Франция?"],
        ["assistant", "KOLEGAПариж."],
      ]);
    });

    it("докато колегата пише, отговорът вече е с неговото име", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("днес бягах 5 км");
      const reply = await stream(0);
      reply.emit({ type: "user-message", message: message("user", "днес бягах 5 км") });
      reply.emit({ type: "writer", colleague: null });
      reply.emit({ type: "text-delta", text: "Това е за Треньора." });
      expect(shown().at(-1)).toEqual(["assistant", "KOLEGAТова е за Треньора."]);

      // KOLEGA предава: следващото съобщение го пише Треньорът.
      reply.emit({ type: "writer", colleague: coach });
      expect(screen.getByRole("status").textContent).toBe("Треньор пише…");
      reply.emit({ type: "text-delta", text: "Записах" });
      expect(shown().slice(-2)).toEqual([
        ["assistant", "KOLEGAТова е за Треньора."],
        ["assistant", "ТреньорЗаписах"],
      ]);

      // Накрая идват записаните съобщения и заместват писаното дотук.
      reply.emit({ type: "message", message: message("assistant", "Това е за Треньора.") });
      reply.emit({
        type: "done",
        message: { ...message("assistant", "Записах 5 км."), colleague: coach },
      });
      await reply.finish();

      expect(shown().slice(-2)).toEqual([
        ["assistant", "KOLEGAТова е за Треньора."],
        ["assistant", "ТреньорЗаписах 5 км."],
      ]);
    });

    it("при грешка след предаване писаното изчезва и остава „Опитай пак“", async () => {
      const { api, stream } = fakeApi([intro]);
      render(<Chat api={api} />);

      await write("днес бягах 5 км");
      const reply = await stream(0);
      reply.emit({ type: "user-message", message: message("user", "днес бягах 5 км") });
      reply.emit({ type: "writer", colleague: null });
      reply.emit({ type: "text-delta", text: "Това е за Треньора." });
      reply.emit({ type: "writer", colleague: coach });
      reply.emit({ type: "text-delta", text: "Запис" });
      reply.emit({ type: "error" });
      await reply.finish();

      expect(shown().at(-1)).toEqual(["user", "днес бягах 5 км"]);
      expect(screen.getByRole("button", { name: t.chat.retry })).toBeTruthy();
    });

    it("когато KOLEGA пита кой колега, има бутон за всеки и изборът се праща", async () => {
      const { api, stream } = fakeApi([
        intro,
        message("user", "купих маратонки за 60 лв"),
        { ...message("assistant", "Кой да поеме това?"), choices: ["Треньор", "Финанси"] },
      ]);
      render(<Chat api={api} />);

      const choices = await screen.findByRole("group", { name: t.chat.choose });
      expect(
        Array.from(choices.querySelectorAll("button")).map((button) => button.textContent),
      ).toEqual(["Треньор", "Финанси"]);

      fireEvent.click(screen.getByRole("button", { name: "Финанси" }));

      const reply = await stream(0);
      expect(reply.kind).toBe("send");
      expect(reply.text).toBe("Финанси");
      // Докато тече отговорът, бутоните ги няма: изборът е направен.
      expect(screen.queryByRole("group", { name: t.chat.choose })).toBeNull();
    });

    it("бутони има само под последното съобщение", async () => {
      const { api } = fakeApi([
        intro,
        message("user", "купих маратонки за 60 лв"),
        { ...message("assistant", "Кой да поеме това?"), choices: ["Треньор", "Финанси"] },
        message("user", "Финанси"),
        {
          ...message("assistant", "Записах 60 лв."),
          colleague: { id: "модул-2", name: "Финанси" },
        },
      ]);
      render(<Chat api={api} />);

      await screen.findByText("Записах 60 лв.");

      expect(screen.queryByRole("group", { name: t.chat.choose })).toBeNull();
    });

    it("бутоните остават, ако след въпроса дойде съобщение, без потребителят да е отговорил (#188)", async () => {
      const { api } = fakeApi([
        intro,
        { ...message("assistant", "На кой колега да дам „smetki.pdf“?"), choices: ["Финанси"] },
        message("assistant", "„trenirovki.pdf“ е готов."),
      ]);
      render(<Chat api={api} />);

      await screen.findByText("„trenirovki.pdf“ е готов.");

      const choices = screen.getByRole("group", { name: t.chat.choose });
      expect(choices.textContent).toBe("Финанси");
    });
  });

  describe("преглед на панела при строенето (#63)", () => {
    it("под съобщението на строителя е работещият преглед в изолирана среда, с „Изглежда добре“ и „Поправи“", async () => {
      const { api, stream } = fakeApi([
        intro,
        message("user", "Изглежда добре"),
        {
          ...message("assistant", "Ето панела с примерни данни."),
          colleague: { id: "builder", name: "Строител" },
          buildId: 7,
          panelPreview: "abc123",
          choices: ["Изглежда добре", "Поправи"],
        },
      ]);
      render(<Chat api={api} />);

      const frame = (await screen.findByTestId("panel-preview")) as HTMLIFrameElement;
      expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
      expect(frame.getAttribute("src")).toBe("/api/builds/7/panel?k=abc123");
      expect(frame.title).toBe(t.panel.preview);

      fireEvent.click(screen.getByRole("button", { name: "Поправи" }));
      expect((await stream(0)).text).toBe("Поправи");
    });

    it("съобщение без преглед няма рамка с панел", async () => {
      const { api } = fakeApi([intro, { ...message("assistant", "Строя панела…"), buildId: 7 }]);
      render(<Chat api={api} />);

      await screen.findByText("Строя панела…");
      expect(screen.queryByTestId("panel-preview")).toBeNull();
    });
  });
});

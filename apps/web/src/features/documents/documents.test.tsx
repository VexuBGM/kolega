import type {
  ChatMessage,
  ColleagueDocumentsResponse,
  DocumentInfo,
  DocumentResponse,
} from "@kolega/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Chat } from "@/features/chat/Chat";
import { Screen } from "@/features/layout/Screen";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import type { DocumentsApi, UploadOutcome } from "@/lib/documents-api";
import type { ColleaguesApi } from "@/lib/settings-api";
import { DocumentSettings } from "./DocumentSettings";
import { DocumentViewer } from "./DocumentViewer";
import { MessageText } from "./MessageText";
import { documentPage } from "./pages";

afterEach(cleanup);

const coach = { id: "coach-1", name: "Треньор" };
const at = "2026-12-02T20:00:00.000Z";

function message(id: number, role: ChatMessage["role"], text: string, colleague = coach) {
  return { id, role, text, colleague: role === "user" ? null : colleague, createdAt: at };
}

function documentInfo(overrides: Partial<DocumentInfo> = {}): DocumentInfo {
  return {
    id: "doc-1",
    name: "plan.pdf",
    status: "ready",
    pageCount: 5,
    colleague: coach,
    createdAt: at,
    deletedAt: null,
    ...overrides,
  };
}

/** Фалшиви документи: тестът решава какво връща всяко извикване. */
function fakeDocuments(overrides: Partial<DocumentsApi> = {}) {
  const api: DocumentsApi = {
    // Чакането е кратко, за да не бави теста.
    pollMs: 20,
    upload: vi.fn(async () => ({ ok: false, error: "network" }) as UploadOutcome),
    processing: vi.fn(async () => ({ count: 0, lastMessageId: null })),
    list: vi.fn(async () => {
      throw new Error("няма");
    }),
    get: vi.fn(async () => null),
    remove: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
    ...overrides,
  };
  return api;
}

function shownTexts() {
  return screen.queryAllByTestId("chat-message-text").map((element) => element.textContent);
}

async function attach(file: File) {
  const input = screen.getByTestId("attach-input") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
}

describe("линк към страница от документ", () => {
  it("маркерът от колегата става линк, който отваря документа на страница 3", () => {
    render(<MessageText text="Интервали 6 по 400 м [[doc:doc-1#3]] и почивка." />);
    const link = screen.getByRole("link", { name: t.documents.pageLinkLabel(3) });
    expect(link.getAttribute("href")).toBe("/dokumenti/doc-1?str=3");
    expect(link.textContent).toBe(t.documents.pageLink(3));
    expect(link.parentElement?.textContent).toBe("Интервали 6 по 400 м стр. 3 и почивка.");
  });

  it("в лентата с последното съобщение маркерът е „стр. 3“, не суровият текст", async () => {
    const api: ChatApi = {
      load: async () => [message(1, "assistant", "Интервали 6 по 400 м [[doc:doc-1#3]].")],
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
    render(
      <Screen colleague={coach} api={api} loadColleagues={async () => []}>
        {() => null}
      </Screen>,
    );
    const bar = screen.getByRole("button", { name: new RegExp(t.layout.openChat) });
    await waitFor(() => expect(bar.textContent).toContain("Интервали 6 по 400 м стр. 3."));
    expect(bar.textContent).not.toContain("[[doc:");
  });

  it("друг адрес не е страница на документ", () => {
    expect(documentPage({ pathname: "/kolegi/coach-1", search: "" })).toBeNull();
    expect(documentPage({ pathname: "/nastroiki", search: "" })).toBeNull();
  });

  it("адресът на линка отваря прегледа на тази страница", () => {
    const page = documentPage({ pathname: "/dokumenti/doc-1", search: "?str=3" });
    render(page as React.ReactElement);
    expect(screen.getByRole("region", { name: t.documents.documents })).toBeTruthy();
  });

  it("прегледът показва документа и е отворен на страница 3", async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    const pages = ["Едно", "Две", "Три: интервали", "Четири", "Пет"];
    const api = fakeDocuments({
      get: vi.fn(async () => ({ document: documentInfo(), pages }) satisfies DocumentResponse),
    });
    render(<DocumentViewer id="doc-1" page={3} api={api} />);

    const current = await screen.findByRole("region", { name: t.documents.page(3) });
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.textContent).toContain("Три: интервали");
    // Превъртането е в effect след показването.
    await waitFor(() => expect(scrolled).toEqual(["str-3"]));
    expect(screen.getAllByTestId("document-page")).toHaveLength(5);
    const file = screen.getByRole("link", { name: t.documents.openFile });
    expect(file.getAttribute("href")).toBe("/api/documents/doc-1/file#page=3");
  });

  it("изтрит документ не се показва, а казва, че е в кошчето", async () => {
    const api = fakeDocuments({
      get: vi.fn(async () => ({
        document: documentInfo({ deletedAt: at }),
        pages: ["тайна"],
      })),
    });
    render(<DocumentViewer id="doc-1" page={1} api={api} />);
    expect(await screen.findByText(t.documents.inTrash)).toBeTruthy();
    expect(screen.queryByText("тайна")).toBeNull();
  });
});

describe("прикачване в чата", () => {
  function chatApi(initial: ChatMessage[], reloaded: ChatMessage[] = initial): ChatApi {
    let loads = 0;
    return {
      load: async () => (loads++ === 0 ? initial : reloaded),
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
  }

  it("качва при колегата в разговора, показва „обработва се“ и после съобщението, че е готов", async () => {
    const before = [message(1, "user", "Здравей"), message(2, "assistant", "Здрасти!")];
    const received = [
      message(3, "user", "Прикачих „plan.pdf“."),
      message(4, "assistant", "Получих „plan.pdf“. Обработва се, ще ти кажа, когато е готов."),
    ];
    const ready = message(5, "assistant", "„plan.pdf“ е готов. Питай ме какво пише в него.");
    /** Сървърът: преди качването нищо, после документ в обработка, накрая готов. */
    let server = { count: 0, lastMessageId: 2 };
    const documents = fakeDocuments({
      upload: vi.fn(async () => {
        server = { count: 1, lastMessageId: 4 };
        return {
          ok: true as const,
          response: { messages: received, document: documentInfo({ status: "processing" }) },
        };
      }),
      processing: vi.fn(async () => server),
    });
    render(<Chat api={chatApi(before, [...before, ...received, ready])} documents={documents} />);
    await screen.findByText("Здрасти!");

    const file = new File(["%PDF"], "plan.pdf", { type: "application/pdf" });
    await attach(file);
    expect(documents.upload).toHaveBeenCalledWith(file, coach.id);
    await waitFor(() => expect(shownTexts()).toContain(received[1]?.text));
    expect(screen.getByRole("status").textContent).toBe(t.documents.processing);

    server = { count: 0, lastMessageId: 5 };
    await waitFor(() => expect(shownTexts().at(-1)).toBe(ready.text));
    await waitFor(() => expect(screen.queryByText(t.documents.processing)).toBeNull());
  });

  it("при KOLEGA качва без колега: сървърът пита на кого да го даде", async () => {
    const documents = fakeDocuments({
      upload: vi.fn(async () => ({
        ok: true as const,
        response: { messages: [], document: null },
      })),
    });
    render(
      <Chat
        api={chatApi([{ id: 1, role: "assistant", text: "Здравей!", createdAt: at }])}
        documents={documents}
      />,
    );
    await screen.findByText("Здравей!");
    await attach(new File(["x"], "a.pdf"));
    expect(documents.upload).toHaveBeenCalledWith(expect.any(File), null);
  });

  it.each([
    ["format", t.documents.errors.format],
    ["too-big", t.documents.errors["too-big"]],
    ["too-many-pages", t.documents.errors["too-many-pages"]],
  ] as const)("отказ „%s“ се казва ясно", async (error, text) => {
    const documents = fakeDocuments({
      upload: vi.fn(async () => ({ ok: false as const, error })),
    });
    render(<Chat api={chatApi([message(1, "assistant", "Здрасти!")])} documents={documents} />);
    await screen.findByText("Здрасти!");
    await attach(new File(["x"], "a.exe"));
    expect((await screen.findByRole("alert")).textContent).toBe(text);
  });
});

describe("документите в страницата с настройки", () => {
  const colleagues = {
    list: vi.fn(async () => [{ id: coach.id, name: coach.name, description: "" }]),
    trash: vi.fn(async () => []),
    remove: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
  } as unknown as ColleaguesApi;

  it("изтриване с потвърждение: документът отива в кошчето и се връща оттам", async () => {
    let state: ColleagueDocumentsResponse = {
      colleague: coach,
      documents: [documentInfo()],
      trash: [],
    };
    const api = fakeDocuments({
      list: vi.fn(async () => state),
      remove: vi.fn(async () => {
        state = { ...state, documents: [], trash: [documentInfo({ deletedAt: at })] };
      }),
      restore: vi.fn(async () => {
        state = { ...state, documents: [documentInfo()], trash: [] };
      }),
    });
    render(<DocumentSettings colleagues={colleagues} api={api} />);

    const card = await screen.findByRole("region", { name: t.documents.ofColleague(coach.name) });
    const list = within(card).getByRole("list", { name: t.documents.documents });
    expect(within(list).getByRole("link", { name: "plan.pdf" }).getAttribute("href")).toBe(
      "/dokumenti/doc-1?str=1",
    );
    expect(list.textContent).toContain(t.documents.pages(5));

    fireEvent.click(
      within(list).getByRole("button", { name: t.documents.removeLabel("plan.pdf") }),
    );
    const confirm = screen.getByRole("alertdialog");
    expect(confirm.textContent).toContain(t.documents.confirmRemove("plan.pdf"));
    expect(api.remove).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: t.documents.remove }));
    });
    expect(api.remove).toHaveBeenCalledWith("doc-1");
    const trash = await screen.findByRole("list", { name: t.documents.trash });
    await waitFor(() => expect(trash.textContent).toContain("plan.pdf"));
    expect(screen.getByRole("list", { name: t.documents.documents }).textContent).toBe("");

    await act(async () => {
      fireEvent.click(
        within(trash).getByRole("button", { name: t.documents.restoreLabel("plan.pdf") }),
      );
    });
    expect(api.restore).toHaveBeenCalledWith("doc-1");
    await waitFor(() =>
      expect(screen.getByRole("list", { name: t.documents.documents }).textContent).toContain(
        "plan.pdf",
      ),
    );
  });

  it("„Откажи“ не трие", async () => {
    const api = fakeDocuments({
      list: vi.fn(async () => ({ colleague: coach, documents: [documentInfo()], trash: [] })),
    });
    render(<DocumentSettings colleagues={colleagues} api={api} />);
    fireEvent.click(
      await screen.findByRole("button", { name: t.documents.removeLabel("plan.pdf") }),
    );
    fireEvent.click(screen.getByRole("button", { name: t.documents.cancel }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(api.remove).not.toHaveBeenCalled();
  });
});

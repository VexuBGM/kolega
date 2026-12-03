import type { ChatMessage, ChatProposal } from "@kolega/shared";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { t } from "@/i18n/bg";
import type { ChatApi } from "@/lib/chat-api";
import { createProposalApi, type ProposalApi } from "@/lib/proposal-api";
import { Chat } from "./Chat";
import { ChatProposals } from "./ChatProposals";

afterEach(cleanup);

const at = "2026-12-01T20:00:00.000Z";
const study: ChatProposal = {
  id: 7,
  from: "Учител",
  to: "Организатор",
  type: "събитие",
  fields: { дата: "2026-12-03", час: "18:00", заглавие: "учене за изпита" },
  status: "pending",
};

function card() {
  return screen.getByTestId("chat-proposal");
}

describe("предложение в чата", () => {
  it("показва кой на кого предлага и какво, с „Приеми“ и „Откажи“", () => {
    render(<ChatProposals proposals={[study]} api={{ decide: async () => study }} />);

    expect(screen.getByText("Учител предлага на Организатор")).toBeTruthy();
    expect(screen.getByText("2026-12-03 · 18:00 · учене за изпита", { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: t.proposal.accept })).toBeTruthy();
    expect(screen.getByRole("button", { name: t.proposal.decline })).toBeTruthy();
  });

  it.each([
    ["accept", t.proposal.accept, "accepted", t.proposal.accepted],
    ["decline", t.proposal.decline, "declined", t.proposal.declined],
  ] as const)(
    "„%s“ записва решението и бутоните изчезват",
    async (decision, button, status, shown) => {
      const decided: string[] = [];
      const api: ProposalApi = {
        decide: async (id, choice) => {
          decided.push(`${id}:${choice}`);
          return { ...study, status };
        },
      };
      render(<ChatProposals proposals={[study]} api={api} />);

      fireEvent.click(screen.getByRole("button", { name: button }));

      await waitFor(() => expect(card().dataset.status).toBe(status));
      expect(decided).toEqual([`7:${decision}`]);
      expect(screen.getByText(shown)).toBeTruthy();
      expect(screen.queryByRole("button", { name: t.proposal.accept })).toBeNull();
    },
  );

  it("ако решението не се запише, картата остава с бутоните и казва да се опита пак", async () => {
    render(
      <ChatProposals
        proposals={[study]}
        api={{
          decide: async () => {
            throw new Error("няма връзка");
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: t.proposal.accept }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", t.proposal.failed);
    expect(card().dataset.status).toBe("pending");
    expect(screen.getByRole("button", { name: t.proposal.accept })).toBeTruthy();
  });

  it("след презареждане картата е в историята на чата със състоянието си, без бутони", async () => {
    const reply: ChatMessage = {
      id: 2,
      role: "assistant",
      text: "Предлагам ти учене в четвъртък от 18:00.",
      colleague: { id: "m-2", name: "Учител" },
      proposals: [{ ...study, status: "accepted" }],
      createdAt: at,
    };
    const api: ChatApi = {
      load: async () => [reply],
      send: async () => {},
      retry: async () => {},
      startNew: async () => {},
    };
    await act(async () => {
      render(<Chat api={api} />);
    });

    await waitFor(() => expect(card().dataset.status).toBe("accepted"));
    expect(screen.getByText(t.proposal.accepted)).toBeTruthy();
    expect(screen.queryByRole("button", { name: t.proposal.accept })).toBeNull();
  });

  it("връзката със сървъра праща решението и връща предложението", async () => {
    const requests: { url: string; body: unknown }[] = [];
    const api = createProposalApi(async (url, init) => {
      requests.push({ url, body: JSON.parse(String(init?.body)) });
      return Response.json({ proposal: { ...study, status: "declined" } });
    });

    expect((await api.decide(7, "decline")).status).toBe("declined");
    expect(requests).toEqual([{ url: "/api/chat/proposals/7", body: { decision: "decline" } }]);
    const failing = createProposalApi(async () =>
      Response.json({ error: "decided" }, { status: 409 }),
    );
    await expect(failing.decide(7, "accept")).rejects.toThrow("409");
  });
});

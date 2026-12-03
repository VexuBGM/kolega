import type { ChatProposal, ChatProposalDecision, ChatProposalResponse } from "@kolega/shared";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Решенията по предложенията между колегите (#66). Подава се отвън, за да се тества без мрежа. */
export type ProposalApi = {
  /** Записва „Приеми“ или „Откажи“ и връща предложението след решението. */
  decide(id: number, decision: ChatProposalDecision["decision"]): Promise<ChatProposal>;
};

export function createProposalApi(
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): ProposalApi {
  return {
    async decide(id, decision) {
      const response = await fetchImpl(`/api/chat/proposals/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision } satisfies ChatProposalDecision),
      });
      if (!response.ok) {
        throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
      }
      return ((await response.json()) as ChatProposalResponse).proposal;
    },
  };
}

export const proposalApi: ProposalApi = createProposalApi();

import type { ChatProposal } from "@kolega/shared";
import { useState } from "react";
import { ProposalCard } from "@/components/chat/ProposalCard";
import { t } from "@/i18n/bg";
import { type ProposalApi, proposalApi } from "@/lib/proposal-api";

/** Картите с предложенията от един отговор: „Приеми“ или „Откажи“, а после решението. */
export function ChatProposals({
  proposals,
  api = proposalApi,
}: {
  proposals: ChatProposal[];
  api?: ProposalApi;
}) {
  if (proposals.length === 0) {
    return null;
  }
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {proposals.map((proposal) => (
        <li key={proposal.id}>
          <Proposal proposal={proposal} api={api} />
        </li>
      ))}
    </ul>
  );
}

function Proposal({ proposal, api }: { proposal: ChatProposal; api: ProposalApi }) {
  const [current, setCurrent] = useState(proposal);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function decide(decision: "accept" | "decline") {
    setBusy(true);
    setFailed(false);
    try {
      setCurrent(await api.decide(proposal.id, decision));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const decided =
    current.status === "accepted"
      ? t.proposal.accepted
      : current.status === "declined"
        ? t.proposal.declined
        : undefined;
  return (
    <div data-testid="chat-proposal" data-status={current.status}>
      <ProposalCard
        label={t.proposal.label(current.from, current.to)}
        onAccept={() => void decide("accept")}
        onDecline={() => void decide("decline")}
        decided={decided}
        busy={busy}
      >
        <span className="block font-normal text-muted-foreground text-sm">{current.type}</span>
        {Object.values(current.fields).map(String).join(" · ")}
      </ProposalCard>
      {failed && (
        <p role="alert" className="mt-1 text-destructive text-sm">
          {t.proposal.failed}
        </p>
      )}
    </div>
  );
}

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { t } from "@/i18n/bg";

type ProposalCardProps = {
  /** Към кого е предложението, например „Предложение към Организатора“. */
  label: string;
  onAccept: () => void;
  onDecline: () => void;
  children: ReactNode;
};

/** Предложение от колега, което потребителят приема или отказва. */
export function ProposalCard({ label, onAccept, onDecline, children }: ProposalCardProps) {
  return (
    <Card data-slot="proposal-card" className="w-full">
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground text-xs">{label}</p>
        <div className="font-semibold">{children}</div>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" className="flex-1" onClick={onAccept}>
          {t.proposal.accept}
        </Button>
        <Button className="flex-1" onClick={onDecline}>
          {t.proposal.decline}
        </Button>
      </div>
    </Card>
  );
}

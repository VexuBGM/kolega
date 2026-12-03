import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { t } from "@/i18n/bg";

type ProposalCardProps = {
  /** Към кого е предложението, например „Предложение към Организатора“. */
  label: string;
  onAccept: () => void;
  onDecline: () => void;
  /** Решеното предложение показва решението вместо бутоните. */
  decided?: string | undefined;
  /** Докато решението се записва, бутоните не се натискат. */
  busy?: boolean;
  children: ReactNode;
};

/** Предложение от колега, което потребителят приема или отказва. */
export function ProposalCard({
  label,
  onAccept,
  onDecline,
  decided,
  busy,
  children,
}: ProposalCardProps) {
  return (
    <Card data-slot="proposal-card" className="w-full">
      <div className="flex flex-col gap-1">
        <p className="text-muted-foreground text-xs">{label}</p>
        <div className="font-semibold">{children}</div>
      </div>
      {decided === undefined ? (
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1" onClick={onAccept} disabled={busy}>
            {t.proposal.accept}
          </Button>
          <Button className="flex-1" onClick={onDecline} disabled={busy}>
            {t.proposal.decline}
          </Button>
        </div>
      ) : (
        <p data-slot="proposal-status" className="text-muted-foreground text-sm">
          {decided}
        </p>
      )}
    </Card>
  );
}

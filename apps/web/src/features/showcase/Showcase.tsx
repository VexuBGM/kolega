import type { ReactNode } from "react";
import { ChatMessage } from "@/components/chat/ChatMessage";
import { Composer } from "@/components/chat/Composer";
import { ProposalCard } from "@/components/chat/ProposalCard";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/input";
import { ThemeToggle } from "@/features/theme/ThemeToggle";
import { t } from "@/i18n/bg";

const s = t.showcase;

/** Всеки цвят от tokens с класа, който го слага като фон. */
const COLORS = {
  background: "bg-background",
  surface: "bg-surface",
  card: "bg-card",
  foreground: "bg-foreground",
  muted: "bg-muted",
  "muted-foreground": "bg-muted-foreground",
  border: "bg-border",
  primary: "bg-primary",
  "primary-foreground": "bg-primary-foreground",
  "primary-text": "bg-primary-text",
  "primary-soft": "bg-primary-soft",
  success: "bg-success",
  "success-soft": "bg-success-soft",
  destructive: "bg-destructive",
} as const;

const DISPLAY_SIZES = { "2xl": "text-2xl", xl: "text-xl", lg: "text-lg" } as const;
const BODY_SIZES = { base: "text-base", sm: "text-sm", xs: "text-xs" } as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h2 className="font-display font-semibold text-lg tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

/** Страница с всички основни компоненти. Образец за вида, не екран на продукта. */
export function Showcase() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col gap-8 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="font-display font-semibold text-xl leading-tight tracking-tight">
            {s.title}
          </h1>
          <p className="text-muted-foreground">{s.intro}</p>
        </div>
        <ThemeToggle />
      </header>

      <Section title={s.colors}>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-7">
          {Object.entries(COLORS).map(([name, className]) => (
            <li key={name} className="flex flex-col gap-1">
              <span
                data-token={name}
                className={`h-control rounded-lg border border-border ${className}`}
              />
              <code className="text-muted-foreground text-xs">{name}</code>
            </li>
          ))}
        </ul>
      </Section>

      <div className="grid gap-8 md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-8">
          <Section title={s.type}>
            <Card>
              <CardTitle>{s.display}</CardTitle>
              {Object.entries(DISPLAY_SIZES).map(([size, className]) => (
                <p
                  key={size}
                  data-text-size={size}
                  className={`font-display font-semibold leading-tight tracking-tight ${className}`}
                >
                  {s.typeSamples[size as keyof typeof DISPLAY_SIZES]}
                </p>
              ))}
            </Card>
            <Card>
              <CardTitle>{s.body}</CardTitle>
              {Object.entries(BODY_SIZES).map(([size, className]) => (
                <p key={size} data-text-size={size} className={className}>
                  {s.typeSamples[size as keyof typeof BODY_SIZES]}
                </p>
              ))}
            </Card>
          </Section>

          <Section title={s.buttons}>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary">{s.save}</Button>
              <Button>{s.openPanel}</Button>
              <Button variant="ghost">{s.back}</Button>
            </div>
          </Section>

          <Section title={s.fields}>
            <Card>
              <Field label={s.kilometres} defaultValue={s.kilometresValue} inputMode="decimal" />
              <Field label={s.note} placeholder={s.notePlaceholder} />
              <p className="text-destructive text-sm">{s.notSaved}</p>
            </Card>
          </Section>

          <Section title={s.cards}>
            <div className="grid gap-3">
              {s.colleagues.map((colleague) => (
                <Card key={colleague.name} className="gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <Avatar name={colleague.name} size="sm" />
                    <span>{colleague.name}</span>
                  </div>
                  <p className="font-display font-semibold text-xl leading-tight tracking-tight">
                    {colleague.value}{" "}
                    <span className="font-medium font-sans text-muted-foreground text-sm tracking-normal">
                      {colleague.unit}
                    </span>
                  </p>
                  <p className="text-muted-foreground text-sm">{colleague.note}</p>
                </Card>
              ))}
            </div>
          </Section>
        </div>

        <Section title={s.chat}>
          <div className="flex flex-col rounded-lg border border-border bg-surface">
            <div className="flex flex-col gap-4 p-4">
              <ChatMessage author={s.coach}>{s.coachAsks}</ChatMessage>
              <ChatMessage>{s.userAnswers}</ChatMessage>
              <ChatMessage
                author={s.coach}
                attachment={
                  <span className="rounded-full bg-success-soft px-3 py-1 font-semibold text-sm text-success">
                    {s.saved}
                  </span>
                }
              >
                {s.coachSaved}
              </ChatMessage>
              <ChatMessage>{s.userAsks}</ChatMessage>
              <ChatMessage
                author={s.coach}
                attachment={
                  <ProposalCard label={s.proposalLabel} onAccept={() => {}} onDecline={() => {}}>
                    <p>{s.proposalWhat}</p>
                    <p>{s.proposalWhen}</p>
                  </ProposalCard>
                }
              >
                {s.coachProposes}
              </ChatMessage>
            </div>
            <div className="p-4">
              <Composer placeholder={s.composerPlaceholder} onSend={() => {}} />
            </div>
          </div>
        </Section>
      </div>
    </main>
  );
}

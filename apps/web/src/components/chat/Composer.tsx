import { type FormEvent, useState } from "react";
import { t } from "@/i18n/bg";

/** Поле за писане в чата. */
export function Composer(props: { placeholder: string; onSend: (text: string) => void }) {
  const [text, setText] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (message) {
      props.onSend(message);
      setText("");
    }
  }

  return (
    <form data-slot="composer" className="flex gap-2" onSubmit={submit}>
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={props.placeholder}
        aria-label={props.placeholder}
        autoComplete="off"
        className="h-control min-w-0 flex-1 rounded-full border border-border bg-card px-4 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
      />
      <button
        type="submit"
        aria-label={t.composer.send}
        className="grid size-control shrink-0 cursor-pointer place-items-center rounded-full bg-primary font-semibold text-lg text-primary-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
      >
        <span aria-hidden="true">↑</span>
      </button>
    </form>
  );
}

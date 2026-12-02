import { type FormEvent, type KeyboardEvent, type ReactNode, useState } from "react";
import { t } from "@/i18n/bg";
import { cn } from "@/lib/utils";

const FIELD =
  "min-w-0 flex-1 border border-border bg-card px-4 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2";

type ComposerProps = {
  placeholder: string;
  onSend: (text: string) => void;
  /** Надпис за екранни четци. Без него е текстът в празното поле. */
  label?: string;
  /** Текстът се държи отвън: полето не се чисти само след изпращане. */
  value?: string;
  onValueChange?: (text: string) => void;
  /** Няколко реда: Enter праща, Shift+Enter е нов ред. */
  multiline?: boolean;
  /** Изпращането е спряно, но в полето може да се пише. */
  sendDisabled?: boolean;
  /** Нещо преди полето, например бутон за прикачване. */
  leading?: ReactNode;
};

/** Поле за писане в чата. */
export function Composer(props: ComposerProps) {
  const [own, setOwn] = useState("");
  const controlled = props.value !== undefined;
  const text = props.value ?? own;

  function change(next: string) {
    setOwn(next);
    props.onValueChange?.(next);
  }

  function send() {
    const message = text.trim();
    if (message && !props.sendDisabled) {
      props.onSend(message);
      if (!controlled) {
        setOwn("");
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  const label = props.label ?? props.placeholder;

  return (
    <form data-slot="composer" className="flex items-end gap-2" onSubmit={submit}>
      {props.leading}
      {props.multiline ? (
        <textarea
          value={text}
          onChange={(event) => change(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={props.placeholder}
          aria-label={label}
          rows={2}
          className={cn(FIELD, "resize-none rounded-lg py-2")}
        />
      ) : (
        <input
          value={text}
          onChange={(event) => change(event.target.value)}
          placeholder={props.placeholder}
          aria-label={label}
          autoComplete="off"
          className={cn(FIELD, "h-control rounded-full")}
        />
      )}
      <button
        type="submit"
        disabled={props.sendDisabled}
        aria-label={t.composer.send}
        className="grid size-control shrink-0 cursor-pointer place-items-center rounded-full bg-primary font-semibold text-lg text-primary-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span aria-hidden="true">↑</span>
      </button>
    </form>
  );
}

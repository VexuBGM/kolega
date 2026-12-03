import { useState } from "react";
import { t } from "@/i18n/bg";
import {
  applyThemeChoice,
  readThemeChoice,
  saveThemeChoice,
  THEME_CHOICES,
  type ThemeChoice,
} from "@/lib/theme";

/** Избор на тема: като устройството, светла или тъмна. */
export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(readThemeChoice);

  function choose(next: ThemeChoice) {
    saveThemeChoice(next);
    applyThemeChoice(next);
    setChoice(next);
  }

  return (
    <fieldset
      aria-label={t.theme.label}
      className="inline-flex h-control gap-1 rounded-lg bg-muted p-1"
    >
      {THEME_CHOICES.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={choice === option}
          onClick={() => choose(option)}
          className="h-full cursor-pointer rounded-lg px-3 font-semibold text-muted-foreground text-sm focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2 aria-pressed:bg-card aria-pressed:text-foreground"
        >
          {t.theme[option]}
        </button>
      ))}
    </fieldset>
  );
}

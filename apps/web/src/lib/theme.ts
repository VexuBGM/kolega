/**
 * Тема: без избор следва настройката на устройството (това го прави CSS-ът в
 * tokens.css). Ръчният избор се пази в браузъра и се слага като data-theme на <html>.
 * Същият ключ се чете и от малкия скрипт в index.html, преди първото рисуване.
 */
export const THEME_STORAGE_KEY = "kolega-theme";

export const THEME_CHOICES = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export function readThemeChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    // Браузърът не дава място за запомняне: остава настройката на устройството.
    return "system";
  }
}

export function saveThemeChoice(choice: ThemeChoice): void {
  try {
    if (choice === "system") {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, choice);
    }
  } catch {
    // Изборът важи до презареждане.
  }
}

export function applyThemeChoice(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === "system") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = choice;
  }
}

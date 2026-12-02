import { PANEL_COLOR_TOKENS, PANEL_FONT_TOKENS, type PanelTokens } from "@kolega/shared";

export type PanelContext = {
  theme: "light" | "dark";
  tokens: PanelTokens;
};

const darkScheme = () => window.matchMedia?.("(prefers-color-scheme: dark)");

function currentTheme(): "light" | "dark" {
  // Ръчно избраната тема надделява над настройката на устройството.
  const chosen = document.documentElement.dataset.theme;
  if (chosen === "light" || chosen === "dark") {
    return chosen;
  }
  return darkScheme()?.matches ? "dark" : "light";
}

/**
 * Чете tokens на приложението, както важат в момента, за да ги получи панелът.
 * Цветовете се подават вече сметнати за текущата тема: панелът е отделен
 * документ и не вижда CSS-а на приложението.
 */
export function readPanelContext(): PanelContext {
  const root = document.documentElement;
  const declared = getComputedStyle(root);
  const tokens: PanelTokens = {};

  const probe = document.createElement("span");
  probe.hidden = true;
  document.body.append(probe);
  for (const name of PANEL_COLOR_TOKENS) {
    if (declared.getPropertyValue(name).trim() === "") {
      continue;
    }
    probe.style.color = `var(${name})`;
    const color = getComputedStyle(probe).color;
    if (color) {
      tokens[name] = color;
    }
  }
  probe.remove();

  for (const name of PANEL_FONT_TOKENS) {
    const value = declared.getPropertyValue(name).trim();
    if (value !== "") {
      tokens[name] = value;
    }
  }
  return { theme: currentTheme(), tokens };
}

/** Вика `onChange`, когато темата се смени: от устройството или от приложението. */
export function watchPanelContext(onChange: () => void): () => void {
  const scheme = darkScheme();
  scheme?.addEventListener("change", onChange);
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "class", "style"],
  });
  return () => {
    scheme?.removeEventListener("change", onChange);
    observer.disconnect();
  };
}

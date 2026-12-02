import { t } from "@/i18n/bg";

/**
 * Логото „к●лега“ от marketing/logo: буквите са в шрифта за заглавия, а „о“ е знакът
 * (кръгче с опашка) в основния цвят. За екранни четци е просто „KOLEGA“.
 */
export function Logo() {
  return (
    <span
      role="img"
      aria-label={t.chat.kolegaName}
      data-testid="logo"
      className="inline-flex items-center font-display font-semibold text-lg tracking-tight"
    >
      <span aria-hidden="true">к</span>
      <svg aria-hidden="true" viewBox="6 1.5 64 76" className="mx-px size-4 fill-primary">
        <circle cx="38" cy="33" r="31.5" />
        <path d="M15 52 L6 77 L33 63 Z" />
      </svg>
      <span aria-hidden="true">лега</span>
    </span>
  );
}

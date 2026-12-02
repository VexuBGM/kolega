import type { ChatAsk } from "@kolega/shared";
import { t } from "@/i18n/bg";

/** Кратките редове „Треньор попита Организатор“: кой кого е питал, докато се пише отговорът. */
export function AskedLines({ asks }: { asks: ChatAsk[] }) {
  if (asks.length === 0) {
    return null;
  }
  return (
    <ul aria-label={t.chat.asks} className="mb-1 flex flex-col gap-1 text-muted-foreground text-xs">
      {asks.map((ask, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: редовете само се добавят
        <li key={index} data-testid="chat-asked">
          {t.chat.asked(ask.from, ask.to)}
        </li>
      ))}
    </ul>
  );
}

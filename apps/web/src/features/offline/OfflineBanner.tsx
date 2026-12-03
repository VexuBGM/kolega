import { useSyncExternalStore } from "react";
import { t } from "@/i18n/bg";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Лента, която казва, че няма мрежа. KOLEGA работи само онлайн (офлайн режимът е #33). */
export function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine);
  if (online) {
    return null;
  }
  return (
    <p
      role="alert"
      data-testid="offline-banner"
      className="bg-primary-soft px-4 py-2 text-center font-semibold text-primary-text text-sm"
    >
      {t.offline.banner}
    </p>
  );
}

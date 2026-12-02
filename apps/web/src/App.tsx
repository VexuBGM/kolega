import {
  ColleagueChatScreen,
  colleagueChatIdFromPath,
} from "@/features/colleagues/ColleagueChatScreen";
import { colleagueIdFromPath } from "@/features/colleagues/ColleagueList";
import { ColleagueScreen } from "@/features/colleagues/ColleagueScreen";
import { documentPage } from "@/features/documents/pages";
import { HealthStatus } from "@/features/health/HealthStatus";
import { Home } from "@/features/home/Home";
import { SETTINGS_PATH } from "@/features/layout/Screen";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { PANEL_CATALOG_PATH, PanelCatalog } from "@/features/panel/PanelCatalog";
import { Settings } from "@/features/settings/Settings";
import { Showcase } from "@/features/showcase/Showcase";
import { ThemeToggle } from "@/features/theme/ThemeToggle";
import { t } from "@/i18n/bg";

/** Адресът на страницата с компоненти: образец за вида, не екран на продукта. */
export const SHOWCASE_PATH = "/komponenti";

export function App() {
  if (window.location.pathname === SHOWCASE_PATH) {
    return <Showcase />;
  }
  if (window.location.pathname === PANEL_CATALOG_PATH) {
    return <PanelCatalog />;
  }
  const chatId = colleagueChatIdFromPath(window.location.pathname);
  if (chatId) {
    return <ColleagueChatScreen moduleId={chatId} />;
  }
  const colleagueId = colleagueIdFromPath(window.location.pathname);
  if (colleagueId) {
    return <ColleagueScreen moduleId={colleagueId} />;
  }
  // Прегледът на документ има свой линк „Към чата“, затова е без горната лента.
  const document = documentPage(window.location);
  if (document) {
    return (
      <main className="flex min-h-dvh flex-col">
        <OfflineBanner />
        {document}
      </main>
    );
  }
  if (window.location.pathname !== SETTINGS_PATH) {
    return <Home />;
  }
  return (
    <main className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2">
        <h1 className="font-display font-semibold text-lg tracking-tight md:text-xl">KOLEGA</h1>
        <div className="flex items-center gap-2">
          <a
            href="/"
            className="rounded-lg px-2 font-semibold text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2"
          >
            {t.settings.back}
          </a>
          <ThemeToggle />
        </div>
      </header>
      <OfflineBanner />
      <Settings />
      <footer className="flex justify-center border-t p-4">
        <HealthStatus />
      </footer>
    </main>
  );
}

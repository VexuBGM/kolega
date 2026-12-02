import { Chat } from "@/features/chat/Chat";
import { ColleagueList, colleagueIdFromPath } from "@/features/colleagues/ColleagueList";
import { ColleagueScreen } from "@/features/colleagues/ColleagueScreen";
import { HealthStatus } from "@/features/health/HealthStatus";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { PANEL_CATALOG_PATH, PanelCatalog } from "@/features/panel/PanelCatalog";
import { Showcase } from "@/features/showcase/Showcase";
import { ThemeToggle } from "@/features/theme/ThemeToggle";

/** Адресът на страницата с компоненти: образец за вида, не екран на продукта. */
export const SHOWCASE_PATH = "/komponenti";

export function App() {
  if (window.location.pathname === SHOWCASE_PATH) {
    return <Showcase />;
  }
  if (window.location.pathname === PANEL_CATALOG_PATH) {
    return <PanelCatalog />;
  }
  const colleagueId = colleagueIdFromPath(window.location.pathname);
  if (colleagueId) {
    return <ColleagueScreen moduleId={colleagueId} />;
  }
  return (
    <main className="flex h-dvh flex-col">
      <header className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <h1 className="font-display font-semibold text-lg tracking-tight md:text-xl">KOLEGA</h1>
        <ThemeToggle />
      </header>
      <OfflineBanner />
      <ColleagueList />
      <Chat />
      <footer className="flex justify-center border-t p-4">
        <HealthStatus />
      </footer>
    </main>
  );
}

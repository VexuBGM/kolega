import {
  ColleagueChatScreen,
  colleagueChatIdFromPath,
} from "@/features/colleagues/ColleagueChatScreen";
import { colleagueIdFromPath } from "@/features/colleagues/ColleagueList";
import { ColleagueScreen } from "@/features/colleagues/ColleagueScreen";
import {
  ConversationsScreen,
  conversationsChatFromPath,
} from "@/features/colleagues/ConversationsScreen";
import { documentPage } from "@/features/documents/pages";
import { Home } from "@/features/home/Home";
import { SETTINGS_PATH } from "@/features/layout/Screen";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { PANEL_CATALOG_PATH, PanelCatalog } from "@/features/panel/PanelCatalog";
import { SettingsScreen } from "@/features/settings/SettingsScreen";
import { Showcase } from "@/features/showcase/Showcase";

/** Адресът на страницата с компоненти: образец за вида, не екран на продукта. */
export const SHOWCASE_PATH = "/komponenti";

export function App() {
  if (window.location.pathname === SHOWCASE_PATH) {
    return <Showcase />;
  }
  if (window.location.pathname === PANEL_CATALOG_PATH) {
    return <PanelCatalog />;
  }
  const conversationsChat = conversationsChatFromPath(window.location.pathname);
  if (conversationsChat !== undefined) {
    return <ConversationsScreen chat={conversationsChat} />;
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
  return <SettingsScreen />;
}

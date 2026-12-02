import { colleagueIdFromPath } from "@/features/colleagues/ColleagueList";
import { ColleagueScreen } from "@/features/colleagues/ColleagueScreen";
import { Home } from "@/features/home/Home";
import { Showcase } from "@/features/showcase/Showcase";

/** Адресът на страницата с компоненти: образец за вида, не екран на продукта. */
export const SHOWCASE_PATH = "/komponenti";

export function App() {
  if (window.location.pathname === SHOWCASE_PATH) {
    return <Showcase />;
  }
  const colleagueId = colleagueIdFromPath(window.location.pathname);
  if (colleagueId) {
    return <ColleagueScreen moduleId={colleagueId} />;
  }
  return <Home />;
}

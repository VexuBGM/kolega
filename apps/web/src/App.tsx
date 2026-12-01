import { HealthStatus } from "@/features/health/HealthStatus";
import { Showcase } from "@/features/showcase/Showcase";
import { ThemeToggle } from "@/features/theme/ThemeToggle";

/** Адресът на страницата с компоненти: образец за вида, не екран на продукта. */
export const SHOWCASE_PATH = "/komponenti";

export function App() {
  if (window.location.pathname === SHOWCASE_PATH) {
    return <Showcase />;
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <h1 className="font-display font-semibold text-xl tracking-tight">KOLEGA</h1>
      <HealthStatus />
      <ThemeToggle />
    </main>
  );
}

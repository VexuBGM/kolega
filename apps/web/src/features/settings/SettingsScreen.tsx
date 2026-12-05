import type { ModuleSummary } from "@kolega/shared";
import { Logo } from "@/components/ui/logo";
import { HealthStatus } from "@/features/health/HealthStatus";
import { MenuShell } from "@/features/layout/Menu";
import { OfflineBanner } from "@/features/offline/OfflineBanner";
import { cn } from "@/lib/utils";
import { Settings } from "./Settings";

/** Екранът с настройките: същото меню вляво като другите екрани (#179). */
export function SettingsScreen(props: { loadColleagues?: () => Promise<ModuleSummary[]> }) {
  return (
    <MenuShell settings load={props.loadColleagues}>
      {(menu) => (
        <main className="flex min-h-0 flex-1 flex-col">
          <header
            className={cn("flex items-center gap-3 border-b px-4 py-2", menu.docked && "lg:hidden")}
          >
            {menu.button}
            <Logo />
          </header>
          <OfflineBanner />
          <Settings />
          <footer className="flex justify-center border-t p-4">
            <HealthStatus />
          </footer>
        </main>
      )}
    </MenuShell>
  );
}

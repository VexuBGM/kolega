import { Chat } from "@/features/chat/Chat";
import { HealthStatus } from "@/features/health/HealthStatus";

export function App() {
  return (
    <main className="flex h-dvh flex-col">
      <h1 className="border-b px-4 py-3 text-center font-semibold text-xl tracking-tight">
        KOLEGA
      </h1>
      <Chat />
      <footer className="flex justify-center border-t p-4">
        <HealthStatus />
      </footer>
    </main>
  );
}

import { HealthStatus } from "@/features/health/HealthStatus";

export function App() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <h1 className="font-semibold text-3xl tracking-tight">KOLEGA</h1>
      <HealthStatus />
    </main>
  );
}

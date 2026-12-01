import type { HealthResponse } from "@kolega/shared";

type Fetch = (input: string) => Promise<Response>;

/** Пита сървъра дали той и базата отговарят. При 503 сървърът пак казва кое не е наред. */
export async function fetchHealth(
  fetchImpl: Fetch = (input) => fetch(input),
): Promise<HealthResponse> {
  const response = await fetchImpl("/api/health");
  if (!response.ok && response.status !== 503) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return (await response.json()) as HealthResponse;
}

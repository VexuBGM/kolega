import type { HealthResponse } from "@kolega/shared";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fetchHealth } from "@/lib/api";
import { HealthStatus } from "./HealthStatus";

afterEach(cleanup);

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("HealthStatus", () => {
  it("показва, че сървърът и базата отговарят", async () => {
    render(<HealthStatus load={async () => ({ server: "ok", database: "ok" })} />);
    expect((await screen.findByTestId("status-server")).textContent).toBe("Сървърът отговаря");
    expect(screen.getByTestId("status-database").textContent).toBe("Базата отговаря");
  });

  it("показва, че базата не отговаря", async () => {
    render(<HealthStatus load={async () => ({ server: "ok", database: "error" })} />);
    expect((await screen.findByTestId("status-database")).textContent).toBe("Базата не отговаря");
    expect(screen.getByTestId("status-server").textContent).toBe("Сървърът отговаря");
  });

  it("показва, че сървърът не отговаря, когато заявката пада", async () => {
    render(<HealthStatus load={() => Promise.reject(new Error("няма връзка"))} />);
    expect((await screen.findByTestId("status-server")).textContent).toBe("Сървърът не отговаря");
    expect(screen.queryByTestId("status-database")).toBeNull();
  });

  it("щом мрежата се върне, проверява пак и сменя „не отговаря“ с „отговаря“ (#146)", async () => {
    let calls = 0;
    const load = async (): Promise<HealthResponse> => {
      calls += 1;
      if (calls === 1) {
        throw new Error("мрежата още не е готова");
      }
      return { server: "ok", database: "ok" };
    };
    render(<HealthStatus load={load} />);
    expect((await screen.findByTestId("status-server")).textContent).toBe("Сървърът не отговаря");

    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await screen.findByText("Сървърът отговаря");
    expect(calls).toBe(2);
  });

  it("докато чака, казва, че проверява", () => {
    render(<HealthStatus load={() => new Promise<HealthResponse>(() => {})} />);
    expect(screen.getByRole("status").textContent).toBe("Проверявам…");
  });
});

describe("fetchHealth", () => {
  it("вика /api/health и връща отговора", async () => {
    const calls: string[] = [];
    const health = await fetchHealth(async (input) => {
      calls.push(String(input));
      return jsonResponse(200, { server: "ok", database: "ok" });
    });
    expect(calls).toEqual(["/api/health"]);
    expect(health).toEqual({ server: "ok", database: "ok" });
  });

  it("при 503 пак връща отговора на сървъра", async () => {
    const health = await fetchHealth(async () =>
      jsonResponse(503, { server: "ok", database: "error" }),
    );
    expect(health).toEqual({ server: "ok", database: "error" });
  });

  it("при друг отговор хвърля грешка", async () => {
    await expect(fetchHealth(async () => new Response("няма", { status: 502 }))).rejects.toThrow();
  });
});

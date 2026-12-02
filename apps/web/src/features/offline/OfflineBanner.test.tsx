import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfflineBanner } from "./OfflineBanner";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setOnline(online: boolean) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}

describe("OfflineBanner", () => {
  it("с мрежа не показва нищо", () => {
    render(<OfflineBanner />);
    expect(screen.queryByTestId("offline-banner")).toBeNull();
  });

  it("без мрежа казва, че KOLEGA работи само онлайн", () => {
    render(<OfflineBanner />);
    act(() => setOnline(false));
    const banner = screen.getByTestId("offline-banner");
    expect(banner.textContent).toBe("Няма връзка. KOLEGA работи само онлайн.");
    expect(banner.getAttribute("role")).toBe("alert");
  });

  it("изчезва, щом мрежата се върне", () => {
    render(<OfflineBanner />);
    act(() => setOnline(false));
    act(() => setOnline(true));
    expect(screen.queryByTestId("offline-banner")).toBeNull();
  });

  it("показва се веднага, ако приложението е отворено без мрежа", () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(<OfflineBanner />);
    expect(screen.getByTestId("offline-banner")).toBeTruthy();
  });
});

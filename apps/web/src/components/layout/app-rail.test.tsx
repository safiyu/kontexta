// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { AppRail } from "./app-rail";

const mockPush = vi.fn();
let mockPathname = "/";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
  }),
  usePathname: () => mockPathname,
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({
    theme: "dark",
    setTheme: vi.fn(),
  }),
}));

beforeEach(() => {
  mockPush.mockReset();
  mockPathname = "/";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AppRail", () => {
  it("renders all 7 primary destinations and highlights active route without fetching", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    mockPathname = "/graph";

    render(<AppRail unresolvedConflicts={2} openActionsCount={5} />);

    expect(screen.getByTestId("app-rail-vault")).toBeTruthy();
    expect(screen.getByTestId("app-rail-actions")).toBeTruthy();
    expect(screen.getByTestId("app-rail-badge-actions").textContent).toBe("5");
    expect(screen.getByTestId("app-rail-graph").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("app-rail-calendar")).toBeTruthy();
    expect(screen.getByTestId("app-rail-hygiene")).toBeTruthy();
    expect(screen.getByTestId("app-rail-conflicts")).toBeTruthy();
    expect(screen.getByTestId("app-rail-brain")).toBeTruthy();
    expect(screen.getByTestId("app-rail-badge-conflicts").textContent).toBe("2");
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("app-rail-brain"));
    expect(mockPush).toHaveBeenCalledWith("/brain");
  });

  it("calls onConfigure when provided instead of navigating", () => {
    const onConfigure = vi.fn();
    render(<AppRail onConfigure={onConfigure} />);

    fireEvent.click(screen.getByTestId("app-rail-configure"));
    expect(onConfigure).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });
});

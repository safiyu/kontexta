// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MermaidViewer } from "./mermaid-viewer";

const renderMock = vi.fn();
const initializeMock = vi.fn();

vi.mock("mermaid", () => ({
  default: {
    initialize: initializeMock,
    render: renderMock,
  },
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "dark" }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

beforeEach(() => {
  renderMock.mockReset();
  initializeMock.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MermaidViewer", () => {
  it("shows loading indicator, renders SVG, supports zoom/reset, Source toggle, and fullscreen Esc close", async () => {
    renderMock.mockResolvedValue({
      svg: '<svg viewBox="0 0 200 100"><rect width="200" height="100" /></svg>',
    });

    render(<MermaidViewer source={"flowchart LR\nA --> B"} filename="arch.mmd" />);

    expect(screen.getByText("Rendering diagram…")).toBeTruthy();

    await waitFor(() => {
      expect(document.querySelector("svg")).not.toBeNull();
    });

    // Zoom in -> 125%, Zoom out -> 100%
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe("125%");

    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(screen.getByRole("button", { name: "Reset zoom" }).textContent).toBe("100%");

    // Source tab shows source code, Diagram tab restores diagram
    fireEvent.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.getByText(/flowchart LR/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Diagram" }));

    // Fullscreen open renders only one diagram SVG in DOM (no duplicate IDs) & Esc closes
    fireEvent.click(screen.getByRole("button", { name: "Open diagram fullscreen" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.querySelectorAll('svg[viewBox="0 0 200 100"]').length).toBe(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelectorAll('svg[viewBox="0 0 200 100"]').length).toBe(1);
  });

  it("copies Mermaid source and exports SVG", async () => {
    renderMock.mockResolvedValue({
      svg: '<svg viewBox="0 0 100 50"><rect width="100" height="50" /></svg>',
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createUrlSpy = vi.fn().mockReturnValue("blob:svg-url");
    const revokeSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createUrlSpy, configurable: true, writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeSpy, configurable: true, writable: true });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    try {
      render(<MermaidViewer source={"sequenceDiagram\nA->>B: Hi"} filename="flow.mmd" />);
      await waitFor(() => expect(document.querySelector("svg")).not.toBeNull());

      fireEvent.click(screen.getByRole("button", { name: "Copy Mermaid source" }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("sequenceDiagram\nA->>B: Hi"));

      fireEvent.click(screen.getByRole("button", { name: "Export diagram as SVG" }));
      expect(createUrlSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith("blob:svg-url");
    } finally {
      Object.defineProperty(URL, "createObjectURL", { value: origCreateObjectURL, configurable: true, writable: true });
      Object.defineProperty(URL, "revokeObjectURL", { value: origRevokeObjectURL, configurable: true, writable: true });
    }
  });

  it("shows AI-ready error card on syntax failure and copies error + source", async () => {
    renderMock.mockRejectedValue(new Error("Parse error on line 2"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(<MermaidViewer source={"flowchart LR\nA ->"} />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.getByText("Could not render Mermaid diagram")).toBeTruthy();
      expect(screen.getByText(/Parse error on line 2/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Copy Error \+ Source for AI/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("Parse error on line 2"),
      );
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("flowchart LR\nA ->"),
      );
    });
  });
});

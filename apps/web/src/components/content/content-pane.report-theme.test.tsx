// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ContentPane } from "./content-pane";

const theme = vi.hoisted(() => ({ current: "dark" as string | undefined }));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: theme.current }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

beforeEach(() => {
  theme.current = "dark";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mockFileFetch(path: string, content: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/files/42") {
        return new Response(
          JSON.stringify({
            id: 42,
            gid: "42@deadbeef12345678",
            project_id: null,
            title: "report-doc",
            content,
            path,
            storage_type: "db",
            content_class: "note",
            tags: [],
            favorite: false,
            folder: "knowledge/html",
            created_at: "2026-12-01T10:00:00Z",
            updated_at: "2026-12-01T10:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "/api/files/42/backlinks") {
        return new Response(JSON.stringify({ backlinks: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    })
  );
}

const pane = () => <ContentPane fileId={42} onDelete={async () => {}} />;
const frameOf = (container: HTMLElement) => container.querySelector("iframe") as HTMLIFrameElement;
const isDarkRoot = (frame: HTMLIFrameElement) => frame.contentDocument!.documentElement.classList.contains("kx-dark");

function renderHtmlPane() {
  mockFileFetch("/kb/knowledge/html/report-doc.html", "<p>report</p>");
  return render(pane());
}

describe("ContentPane HTML report dark/light toggle", () => {
  it("starts darkened in the dark app theme with a Show original button", async () => {
    const { container } = renderHtmlPane();
    await screen.findByRole("button", { name: "Show original" });
    expect(frameOf(container).getAttribute("srcdoc")).toContain('class="kx-dark"');
  });

  it("shows the original and darkens again without reloading the frame", async () => {
    const { container } = renderHtmlPane();
    fireEvent.click(await screen.findByRole("button", { name: "Show original" }));
    await screen.findByRole("button", { name: "Darken report" });
    const srcdoc = frameOf(container).getAttribute("srcdoc");
    expect(isDarkRoot(frameOf(container))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Darken report" }));
    expect(screen.getByRole("button", { name: "Show original" })).toBeTruthy();
    expect(isDarkRoot(frameOf(container))).toBe(true);
    expect(frameOf(container).getAttribute("srcdoc")).toBe(srcdoc);
  });

  it("starts original in the light app theme and can be darkened", async () => {
    theme.current = "light";
    const { container } = renderHtmlPane();
    fireEvent.click(await screen.findByRole("button", { name: "Darken report" }));
    expect(screen.getByRole("button", { name: "Show original" })).toBeTruthy();
    expect(isDarkRoot(frameOf(container))).toBe(true);
  });

  it("follows the app theme again after the theme changes", async () => {
    const { container, rerender } = renderHtmlPane();
    fireEvent.click(await screen.findByRole("button", { name: "Show original" }));
    await screen.findByRole("button", { name: "Darken report" });
    theme.current = "light";
    rerender(pane());
    theme.current = "dark";
    rerender(pane());
    await screen.findByRole("button", { name: "Show original" });
    expect(isDarkRoot(frameOf(container))).toBe(true);
  });

  it("shows no report theme button for a markdown file", async () => {
    mockFileFetch("/kb/knowledge/notes/report-doc.md", "# Title\n\nBody.");
    render(pane());
    await screen.findByRole("button", { name: "Full width" });
    expect(screen.queryByRole("button", { name: /show original|darken report/i })).toBeNull();
  });
});

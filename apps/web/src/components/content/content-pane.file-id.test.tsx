// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { ContentPane } from "./content-pane";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ContentPane file ID badge", () => {
  it("displays the file ID in the viewer toolbar and copies #id on click", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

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
              title: "auth-notes",
              content: "# Auth Notes\n\nJWT rotation rules.",
              path: "/kb/knowledge/dictionary/auth-notes.md",
              storage_type: "db",
              content_class: "dictionary",
              tags: [],
              favorite: false,
              folder: "knowledge/dictionary",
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

    render(<ContentPane fileId={42} onDelete={vi.fn()} />);

    const badge = await waitFor(() => screen.getByTestId("viewer-file-id"));
    expect(badge.textContent).toContain("#42");

    fireEvent.click(badge);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("#42");
    });
  });
});

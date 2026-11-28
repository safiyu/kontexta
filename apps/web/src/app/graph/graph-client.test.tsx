// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { GraphClient } from "./graph-client";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

beforeEach(() => {
  mockPush.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("GraphClient", () => {
  it("renders graph nodes, opens node inspector, and navigates to /?file=<id> on Open in Vault", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        nodes: [
          {
            id: 11,
            title: "Auth Spec",
            path: "/kb/knowledge/dictionary/auth.md",
            project_id: null,
            storage_type: "local",
            content_class: "dictionary",
            tags: ["security"],
          },
          {
            id: 12,
            title: "Cookie Notes",
            path: "/kb/knowledge/notes/cookies.md",
            project_id: null,
            storage_type: "local",
            content_class: "note",
            tags: ["security"],
          },
        ],
        edges: [{ source: 12, target: 11, kind: "link", weight: 2 }],
        tags: ["security"],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GraphClient />);

    await waitFor(() => {
      expect(screen.getByText("Auth Spec")).toBeTruthy();
      expect(screen.getByText("Cookie Notes")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Auth Spec"));

    expect(screen.getByText("#11 · dictionary")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open in Vault/i }));
    expect(mockPush).toHaveBeenCalledWith("/?file=11");
  });

  it("aborts stale graph fetch when Journal toggle is clicked rapidly", async () => {
    let resolveFirst!: (v: any) => void;
    let firstSignal: AbortSignal | null | undefined;

    const fetchMock = vi
      .fn()
      .mockImplementationOnce((_url: string, init?: RequestInit) => {
        firstSignal = init?.signal;
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          nodes: [
            {
              id: 99,
              title: "Fresh Journal Node",
              path: "/kb/journal/demo/99.md",
              project_id: null,
              storage_type: "local",
              content_class: "journal",
              tags: [],
            },
          ],
          edges: [],
          tags: [],
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<GraphClient />);

    const journalToggle = screen.getByRole("button", { name: "Journal" });
    fireEvent.click(journalToggle);

    expect(firstSignal?.aborted).toBe(true);

    await waitFor(() => {
      expect(screen.getByText("Fresh Journal Node")).toBeTruthy();
    });

    // Resolving the aborted first request afterward must not overwrite the fresh node
    resolveFirst({
      ok: true,
      json: async () => ({
        nodes: [
          {
            id: 1,
            title: "Stale Node",
            path: "/kb/knowledge/notes/1.md",
            project_id: null,
            storage_type: "local",
            content_class: "note",
            tags: [],
          },
        ],
        edges: [],
        tags: [],
      }),
    });

    await waitFor(() => {
      expect(screen.getByText("Fresh Journal Node")).toBeTruthy();
      expect(screen.queryByText("Stale Node")).toBeNull();
    });
  });
});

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

  it("supports layout switching, class legend filtering, hide orphans, local 1-hop, and inline preview", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/files/11") {
        return { ok: true, json: async () => ({ id: 11, title: "Auth Spec", content: "## Token Rules\nRotate hourly." }) };
      }
      return {
        ok: true,
        json: async () => ({
          nodes: [
            { id: 11, title: "Auth Spec", path: "/kb/dictionary/auth.md", project_id: null, storage_type: "local", content_class: "dictionary", tags: ["sec"] },
            { id: 12, title: "Cookie Notes", path: "/kb/notes/cookies.md", project_id: null, storage_type: "local", content_class: "note", tags: ["sec"] },
            { id: 13, title: "Isolated Note", path: "/kb/notes/orphan.md", project_id: null, storage_type: "local", content_class: "note", tags: [] },
          ],
          edges: [{ source: 12, target: 11, kind: "link", weight: 2 }],
          tags: ["sec"],
          projects: [{ id: 1, name: "demo" }],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<GraphClient />);

    await waitFor(() => {
      expect(screen.getByText("Auth Spec")).toBeTruthy();
      expect(screen.getByText("Isolated Note")).toBeTruthy();
    });

    // Switch layout modes
    fireEvent.click(screen.getByRole("button", { name: "radial" }));
    fireEvent.click(screen.getByRole("button", { name: "cluster" }));

    // Hide orphans removes Isolated Note (degree 0)
    fireEvent.click(screen.getByRole("button", { name: /Hide orphans/i }));
    expect(screen.queryByText("Isolated Note")).toBeNull();
    expect(screen.getByText("Auth Spec")).toBeTruthy();

    // Clicking class legend filters to Dictionary only
    fireEvent.click(screen.getByRole("button", { name: "Dictionary" }));
    expect(screen.getByText("Auth Spec")).toBeTruthy();
    expect(screen.queryByText("Cookie Notes")).toBeNull();

    // Clear class filter and select Auth Spec -> renders inline preview & 1-hop isolation
    fireEvent.click(screen.getByRole("button", { name: "Dictionary" }));
    fireEvent.click(screen.getByText("Auth Spec"));
    await waitFor(() => {
      expect(screen.getByText(/Rotate hourly\./)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "1-hop" }));
    expect(screen.getAllByText("Auth Spec").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Cookie Notes").length).toBeGreaterThanOrEqual(1);
  });

  it("jumps to the top search hit on Enter and keeps radial layout stable on node select", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        nodes: [
          { id: 21, title: "Alpha Spec", path: "/kb/dictionary/alpha.md", project_id: null, storage_type: "local", content_class: "dictionary", tags: [] },
          { id: 22, title: "Beta Guide", path: "/kb/notes/beta.md", project_id: null, storage_type: "local", content_class: "note", tags: [] },
        ],
        edges: [{ source: 22, target: 21, kind: "link", weight: 2 }],
        tags: [],
        projects: [],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(<GraphClient />);
    await waitFor(() => {
      expect(screen.getByText("Alpha Spec")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "radial" }));
    const searchInput = screen.getByPlaceholderText(/Find node/i);
    fireEvent.change(searchInput, { target: { value: "Beta" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByText("#22 · note")).toBeTruthy();
    });

    fireEvent.click(screen.getAllByText("Alpha Spec")[0]);
    await waitFor(() => {
      expect(screen.getByText("#21 · dictionary")).toBeTruthy();
    });
  });

  it("renders semantic similarity edges, displays match score in inspector, and toggles Semantic visibility", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        nodes: [
          {
            id: 31,
            title: "Ingress Setup",
            path: "/kb/notes/ingress.md",
            project_id: null,
            storage_type: "local",
            content_class: "note",
            tags: [],
          },
          {
            id: 32,
            title: "Cert Manager",
            path: "/kb/notes/certs.md",
            project_id: null,
            storage_type: "local",
            content_class: "note",
            tags: [],
          },
        ],
        edges: [
          {
            source: 31,
            target: 32,
            kind: "semantic",
            weight: 0.84,
            similarity: 0.84,
            method: "embedding",
          },
        ],
        tags: [],
        projects: [],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(<GraphClient />);

    await waitFor(() => {
      expect(screen.getByText("Ingress Setup")).toBeTruthy();
      expect(screen.getByText("2 nodes · 1 edges")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Ingress Setup"));
    await waitFor(() => {
      expect(screen.getByText("Semantically Related (1)")).toBeTruthy();
      expect(screen.getByText(/84% match · AI/)).toBeTruthy();
    });

    const semanticToggle = screen.getByRole("button", { name: "Semantic" });
    fireEvent.click(semanticToggle);

    expect(screen.getByText("2 nodes · 0 edges")).toBeTruthy();
    expect(screen.getByText("Semantically Related (0)")).toBeTruthy();

    fireEvent.click(semanticToggle);
    expect(screen.getByText("2 nodes · 1 edges")).toBeTruthy();
  });
});

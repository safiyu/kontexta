// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { HygieneClient } from "./hygiene-client";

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

describe("HygieneClient", () => {
  it("renders hygiene report tabs, navigates to /?file=<id>, and triggers embedding backfill", async () => {
    const sampleReport = {
      summary: {
        duplicates_count: 1,
        dictionary_overlaps_count: 0,
        stale_references_count: 1,
      },
      embedding_stats: {
        total_files: 4,
        chunked_files: 4,
        total_chunks: 8,
        embedded_chunks: 4,
        model_id: "Xenova/all-MiniLM-L6-v2",
      },
      duplicates: [
        {
          file_a: { id: 10, title: "Doc A", path: "/kb/a.md", project_id: null, content_class: "note" },
          file_b: { id: 11, title: "Doc B", path: "/kb/b.md", project_id: null, content_class: "note" },
          similarity: 0.92,
          same_class: true,
        },
      ],
      dictionary_overlaps: [],
      stale_references: [
        {
          file_id: 21,
          file_title: "Outdated Spec",
          file_path: "/kb/spec.md",
          line: 14,
          referenced_path: "src/old.ts",
          project_id: 1,
          project_name: "app",
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => sampleReport })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ chunked_files: 0, embedded_chunks: 4, pending_chunks: 0, model_available: true }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => sampleReport });

    vi.stubGlobal("fetch", fetchMock);

    render(<HygieneClient />);

    await waitFor(() => {
      expect(screen.getByText(/92% similar/)).toBeTruthy();
      expect(screen.getByText("50%")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Stale References/i }));
    expect(screen.getByText("src/old.ts")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Open in Vault/i }));
    expect(mockPush).toHaveBeenCalledWith("/?file=21");

    fireEvent.click(screen.getByRole("button", { name: /Build Embeddings/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/hygiene", { method: "POST" });
    });
  });

  it("supports 1-click suggestion replace, dismissal, and Compare & Merge modal actions", async () => {
    const sampleReport = {
      summary: {
        duplicates_count: 1,
        dictionary_overlaps_count: 0,
        stale_references_count: 1,
        dismissed_count: 0,
      },
      embedding_stats: {
        total_files: 3,
        chunked_files: 3,
        total_chunks: 6,
        embedded_chunks: 6,
        model_id: "Xenova/all-MiniLM-L6-v2",
      },
      duplicates: [
        {
          item_key: "10:11",
          file_a: { id: 10, title: "Doc A", path: "/kb/a.md", project_id: null, content_class: "note" },
          file_b: { id: 11, title: "Doc B", path: "/kb/b.md", project_id: null, content_class: "note" },
          similarity: 0.94,
          same_class: true,
        },
      ],
      dictionary_overlaps: [],
      stale_references: [
        {
          item_key: "21:src/old.ts",
          file_id: 21,
          file_title: "Outdated Spec",
          file_path: "/kb/spec.md",
          line: 14,
          line_context: "See `src/old.ts` for config.",
          referenced_path: "src/old.ts",
          project_id: 1,
          project_name: "app",
          suggestions: ["src/new.ts"],
        },
      ],
    };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/files/10") {
        return { ok: true, json: async () => ({ id: 10, title: "Doc A", path: "/kb/a.md", content: "Content A", tags: ["t1"] }) };
      }
      if (url === "/api/files/11") {
        return { ok: true, json: async () => ({ id: 11, title: "Doc B", path: "/kb/b.md", content: "Content B", tags: ["t2"] }) };
      }
      if (url === "/api/hygiene/resolve" && init?.method === "POST") {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => sampleReport };
    });

    vi.stubGlobal("fetch", fetchMock);

    render(<HygieneClient />);

    // Open Compare & Merge modal and trigger Save Merged
    fireEvent.click(await screen.findByRole("button", { name: /Compare & Merge/i }));
    await waitFor(() => {
      expect(screen.getByText("Content A")).toBeTruthy();
      expect(screen.getByText("Content B")).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Merged & Delete #11/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/hygiene/resolve",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"action":"merge"'),
        })
      );
    });

    // Switch to Stale References and verify active-branch disclaimer + 1-click suggestion Replace
    fireEvent.click(screen.getByRole("button", { name: /Stale References/i }));
    expect(screen.getByRole("note")).toBeTruthy();
    expect(screen.getByText(/currently checked-out working tree/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Replace → src\/new\.ts/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/hygiene/resolve",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"action":"replace_ref"'),
        })
      );
    });
  });
});

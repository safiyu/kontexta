// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ContentPane } from "./content-pane";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const STORAGE_KEY = "kontexta:content-width:v1";

let storage: ReturnType<typeof createMemoryStorage>;

// jsdom here has no localStorage, so tests install an in-memory one.
function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
}

beforeEach(() => {
  storage = createMemoryStorage();
  vi.stubGlobal("localStorage", storage);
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
            title: "width-doc",
            content,
            path,
            storage_type: "db",
            content_class: "note",
            tags: [],
            favorite: false,
            folder: "knowledge/notes",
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

function renderMarkdownPane() {
  mockFileFetch("/kb/knowledge/notes/width-doc.md", "# Title\n\nBody text.");
  return render(<ContentPane fileId={42} onDelete={async () => {}} />);
}

const proseClass = (container: HTMLElement) => (container.querySelector(".prose") as HTMLElement).className;

describe("ContentPane markdown width toggle", () => {
  it("starts readable with a Full width button for a markdown file", async () => {
    const { container } = renderMarkdownPane();
    await screen.findByRole("button", { name: "Full width" });
    expect(proseClass(container)).toContain("max-w-[100ch]");
  });

  it("switches to full on click and persists the choice", async () => {
    const { container } = renderMarkdownPane();
    fireEvent.click(await screen.findByRole("button", { name: "Full width" }));
    expect(proseClass(container)).toContain("max-w-none");
    expect(screen.getByRole("button", { name: "Readable width" })).toBeTruthy();
    expect(storage.getItem(STORAGE_KEY)).toBe("full");
  });

  it("restores a stored full choice on mount", async () => {
    storage.setItem(STORAGE_KEY, "full");
    const { container } = renderMarkdownPane();
    await screen.findByRole("button", { name: "Readable width" });
    expect(proseClass(container)).toContain("max-w-none");
  });

  it("falls back to readable when the stored value is invalid", async () => {
    storage.setItem(STORAGE_KEY, "wide");
    const { container } = renderMarkdownPane();
    await screen.findByRole("button", { name: "Full width" });
    expect(proseClass(container)).toContain("max-w-[100ch]");
  });

  it("does not crash when localStorage throws", async () => {
    vi.spyOn(storage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { container } = renderMarkdownPane();
    await screen.findByRole("button", { name: "Full width" });
    expect(proseClass(container)).toContain("max-w-[100ch]");
  });

  it("applies the width toggle to an html report", async () => {
    mockFileFetch("/kb/knowledge/html/width-doc.html", "<p>report</p>");
    render(<ContentPane fileId={42} onDelete={async () => {}} />);
    const frame = (await screen.findByTitle("report")) as HTMLIFrameElement;
    expect(frame.getAttribute("srcdoc")).not.toMatch(/<html class="[^"]*kx-full/);
    fireEvent.click(await screen.findByRole("button", { name: "Full width" }));
    expect(frame.contentDocument!.documentElement.classList.contains("kx-full")).toBe(true);
    expect(screen.getByRole("button", { name: "Readable width" })).toBeTruthy();
    expect(storage.getItem(STORAGE_KEY)).toBe("full");
  });

  it("restores a stored full choice for an html report", async () => {
    storage.setItem(STORAGE_KEY, "full");
    mockFileFetch("/kb/knowledge/html/width-doc.html", "<p>report</p>");
    render(<ContentPane fileId={42} onDelete={async () => {}} />);
    const frame = (await screen.findByTitle("report")) as HTMLIFrameElement;
    await screen.findByRole("button", { name: "Readable width" });
    expect(frame.contentDocument!.documentElement.classList.contains("kx-full")).toBe(true);
  });
});

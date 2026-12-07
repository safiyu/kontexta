// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { SearchDialog, type SearchResult } from "./search-dialog";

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

const PLACEHOLDER = "Search files, #id, tag:name, or > commands...";

describe("SearchDialog", () => {
  it("queries /api/search for #id, displays human source label, and selects on click or Enter", async () => {
    const result: SearchResult = {
      id: 42,
      title: "Design Spec",
      storage_type: "local",
      path: "/kb/knowledge/notes/design-spec.md",
      project_id: null,
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [result],
    });
    vi.stubGlobal("fetch", fetchMock);

    const onSelectFile = vi.fn();
    const onClose = vi.fn();
    render(<SearchDialog open onClose={onClose} onSelectFile={onSelectFile} />);

    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "#42" } });

    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/search?q=%2342",
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
      },
      { timeout: 1500 }
    );

    await waitFor(() => {
      expect(screen.getByText("Design Spec")).toBeTruthy();
      expect(screen.getByText(/#42 · Knowledge Base ·/)).toBeTruthy();
      expect(screen.getByText("1 result")).toBeTruthy();
    });

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectFile).toHaveBeenCalledWith(result);

    fireEvent.click(screen.getByText("Design Spec"));
    expect(onSelectFile).toHaveBeenCalledTimes(2);
  });

  it("shows API search error message when /api/search returns HTTP 400", async () => {
    const result: SearchResult = {
      id: 7,
      title: "Auth Overview",
      storage_type: "local",
      path: "/kb/knowledge/auth.md",
      project_id: null,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [result],
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: "Invalid search query" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<SearchDialog open onClose={vi.fn()} onSelectFile={vi.fn()} />);
    const input = screen.getByPlaceholderText(PLACEHOLDER);

    fireEvent.change(input, { target: { value: "auth" } });
    await waitFor(() => {
      expect(screen.getByText("Auth Overview")).toBeTruthy();
    }, { timeout: 1500 });

    fireEvent.change(input, { target: { value: "foo OR" } });
    await waitFor(() => {
      expect(screen.queryByText("Auth Overview")).toBeNull();
      expect(screen.getByText("Couldn't run that search")).toBeTruthy();
      expect(screen.getByText("Invalid search query")).toBeTruthy();
    }, { timeout: 1500 });
  });

  it("passes include_journal=1 when includeJournal is true", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SearchDialog open includeJournal onClose={vi.fn()} onSelectFile={vi.fn()} />);
    const input = screen.getByPlaceholderText(PLACEHOLDER);

    fireEvent.change(input, { target: { value: "session" } });
    await waitFor(
      () => {
        expect(fetchMock).toHaveBeenCalledWith(
          "/api/search?q=session&include_journal=1",
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
      },
      { timeout: 1500 }
    );
  });

  it("renders highlighted title_highlight and match_excerpt snippets with <mark>", async () => {
    const result: SearchResult = {
      id: 9,
      title: "Token Guide",
      title_highlight: "<<<Token>>> Guide",
      match_excerpt: "…rotating <<<tokens>>> every 24 hours…",
      storage_type: "reference",
      path: "/repo/docs/token-guide.md",
      project_id: 3,
      content_class: "dictionary",
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [result],
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SearchDialog open onClose={vi.fn()} onSelectFile={vi.fn()} />);
    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "token" } });

    await waitFor(() => {
      const marks = document.querySelectorAll("mark");
      expect(marks.length).toBe(2);
      expect(marks[0].textContent).toBe("Token");
      expect(marks[1].textContent).toBe("tokens");
      expect(screen.getByText("dictionary")).toBeTruthy();
      expect(screen.getByText(/#9 · Project ·/)).toBeTruthy();
    }, { timeout: 1500 });
  });

  it("supports > command mode and shows recent files when query is empty", () => {
    const onRunGraph = vi.fn();
    const onSelectFile = vi.fn();
    const onClose = vi.fn();
    const recent: SearchResult = {
      id: 12,
      title: "Recent Doc",
      storage_type: "local",
      path: "/kb/knowledge/notes/recent.md",
      project_id: null,
    };

    render(
      <SearchDialog
        open
        onClose={onClose}
        onSelectFile={onSelectFile}
        recentFiles={[recent]}
        commands={[
          { id: "graph", label: "Open Knowledge Graph", hint: "/graph", onRun: onRunGraph },
          { id: "new", label: "New File", onRun: vi.fn() },
        ]}
      />
    );

    expect(screen.getByText("Recent")).toBeTruthy();
    expect(screen.getByText("Recent Doc")).toBeTruthy();

    const input = screen.getByPlaceholderText(PLACEHOLDER);
    fireEvent.change(input, { target: { value: "> graph" } });

    expect(screen.getByText("Open Knowledge Graph")).toBeTruthy();
    expect(screen.queryByText("New File")).toBeNull();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onRunGraph).toHaveBeenCalledTimes(1);
  });

  it("supports clickable filter chips, inline clear button, Copy #id without selecting, and keyboard scrollIntoView", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const hits: SearchResult[] = [
      { id: 101, title: "First Match", storage_type: "local", path: "/kb/1.md", project_id: null },
      { id: 102, title: "Second Match", storage_type: "local", path: "/kb/2.md", project_id: null },
    ];
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => hits,
    });
    vi.stubGlobal("fetch", fetchMock);

    const onSelectFile = vi.fn();
    render(<SearchDialog open onClose={vi.fn()} onSelectFile={onSelectFile} />);

    // Click tag: filter chip prefills input and shows Clear search button
    fireEvent.click(screen.getByRole("button", { name: /tag:name/i }));
    const input = screen.getByPlaceholderText(PLACEHOLDER) as HTMLInputElement;
    expect(input.value).toBe("tag:");

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input.value).toBe("");

    // Search and test Copy #id + ArrowDown scrollIntoView
    fireEvent.change(input, { target: { value: "match" } });
    await waitFor(() => expect(screen.getByText("Second Match")).toBeTruthy(), { timeout: 1500 });

    fireEvent.click(screen.getByRole("button", { name: "Copy #101" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("#101"));
    expect(onSelectFile).not.toHaveBeenCalled();

    const secondRow = document.querySelector('[data-palette-idx="1"]') as HTMLElement | null;
    expect(secondRow).not.toBeNull();
    const scrollSpy = vi.fn();
    secondRow!.scrollIntoView = scrollSpy;

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });
  });
});

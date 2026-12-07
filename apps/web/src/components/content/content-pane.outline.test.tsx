// @vitest-environment jsdom
import { StrictMode } from "react";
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

const SAMPLE_MARKDOWN = [
  "# Overview",
  "",
  "Intro copy.",
  "",
  "## Setup `config` &amp; [Guide](https://example.com)",
  "",
  "Details.",
  "",
  "## Overview",
  "",
  "Duplicate heading.",
].join("\n");

function mockFileFetch(content: string) {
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
            title: "outline-doc",
            content,
            path: "/kb/knowledge/notes/outline-doc.md",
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

describe("ContentPane document outline navigation", () => {
  it("scrolls the viewer container to the clicked heading in StrictMode without using document.getElementById", async () => {
    mockFileFetch(SAMPLE_MARKDOWN);

    const { container } = render(
      <StrictMode>
        <ContentPane fileId={42} onDelete={vi.fn()} />
      </StrictMode>
    );

    const tocButton = await waitFor(() => screen.getByRole("button", { name: "Table of contents" }));
    const headingEl = container.querySelector('h2[id="overview-2"]') as HTMLElement | null;
    expect(headingEl).not.toBeNull();

    const scrollContainer = headingEl!.closest(".overflow-auto") as HTMLDivElement | null;
    expect(scrollContainer).not.toBeNull();

    Object.defineProperty(scrollContainer!, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(scrollContainer!, "clientHeight", { value: 500, configurable: true });
    Object.defineProperty(scrollContainer!, "scrollTop", { value: 100, writable: true, configurable: true });
    scrollContainer!.getBoundingClientRect = () => ({ top: 80 } as DOMRect);
    headingEl!.getBoundingClientRect = () => ({ top: 680 } as DOMRect);
    const scrollToSpy = vi.fn();
    scrollContainer!.scrollTo = scrollToSpy;

    const getByIdSpy = vi.spyOn(document, "getElementById");

    fireEvent.click(tocButton);
    const items = await waitFor(() => screen.getAllByRole("button", { name: "Overview" }));
    fireEvent.click(items[1]);

    // Top = 100 + (680 - 80) - 24 = 676
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 676, behavior: "smooth" });
    expect(getByIdSpy).not.toHaveBeenCalled();
    expect(screen.queryByText("Outline")).toBeNull();
  });

  it("falls back to target.scrollIntoView when the container is not vertically scrollable", async () => {
    mockFileFetch(SAMPLE_MARKDOWN);

    const { container } = render(
      <StrictMode>
        <ContentPane fileId={42} onDelete={vi.fn()} />
      </StrictMode>
    );

    const tocButton = await waitFor(() => screen.getByRole("button", { name: "Table of contents" }));
    const targetHeading = container.querySelector('h2[id="setup-config-guide"]') as HTMLElement | null;
    expect(targetHeading).not.toBeNull();

    const scrollIntoViewSpy = vi.fn();
    targetHeading!.scrollIntoView = scrollIntoViewSpy;

    fireEvent.click(tocButton);
    const outlineItem = await waitFor(() => screen.getByRole("button", { name: "Setup config & Guide" }));
    fireEvent.click(outlineItem);

    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(screen.queryByText("Outline")).toBeNull();
  });

  it("scrolls to scrollToSection heading automatically when loaded from search results", async () => {
    mockFileFetch(SAMPLE_MARKDOWN);

    const { container } = render(
      <StrictMode>
        <ContentPane
          fileId={42}
          onDelete={vi.fn()}
          scrollToSection={{ fileId: 42, heading: "Setup config & Guide", nonce: 1 }}
        />
      </StrictMode>
    );

    const targetHeading = await waitFor(() => {
      const el = container.querySelector('h2[id="setup-config-guide"]') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    });

    const scrollIntoViewSpy = vi.fn();
    targetHeading.scrollIntoView = scrollIntoViewSpy;

    await waitFor(() => {
      expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    });
  });
});

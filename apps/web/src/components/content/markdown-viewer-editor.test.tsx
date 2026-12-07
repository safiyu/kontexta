// @vitest-environment jsdom
import { StrictMode } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { MarkdownViewer, createHeadingSlugger, extractMarkdownHeadings } from "./markdown-viewer";
import { MarkdownEditor } from "./markdown-editor";

afterEach(() => cleanup());

describe("MarkdownViewer heading slugger", () => {
  it("deduplicates repeated heading IDs cleanly", () => {
    const slug = createHeadingSlugger();
    expect(slug("Overview")).toBe("overview");
    expect(slug("Overview")).toBe("overview-2");
    expect(slug("Overview")).toBe("overview-3");

    const { container } = render(
      <MarkdownViewer content={"## Overview\n\nFirst\n\n## Overview\n\nSecond\n"} />
    );
    const headings = Array.from(container.querySelectorAll("h2"));
    expect(headings.map((h) => h.id)).toEqual(["overview", "overview-2"]);
  });

  it("keeps deterministic heading IDs under React StrictMode", () => {
    const { container } = render(
      <StrictMode>
        <MarkdownViewer
          content={"# Intro\n\n## Overview\n\nFirst\n\n## Overview\n\nSecond\n"}
        />
      </StrictMode>
    );
    const headings = Array.from(container.querySelectorAll("h1, h2"));
    expect(headings.map((h) => h.id)).toEqual(["intro", "overview", "overview-2"]);
  });

  it("matches extractMarkdownHeadings IDs across fences, inline code, links, entities, and Unicode", () => {
    const markdown = [
      "# Café &amp; Setup",
      "",
      "```md",
      "## Not a heading in backticks",
      "```",
      "",
      "~~~md",
      "## Not a heading in tildes",
      "~~~",
      "",
      "## Using `code` and [Links](https://example.com)",
      "",
      "## Café &amp; Setup",
      "",
      "#### Level Four",
    ].join("\n");

    const extracted = extractMarkdownHeadings(markdown);
    expect(extracted).toEqual([
      { level: 1, text: "Café & Setup", id: "café-setup" },
      { level: 2, text: "Using code and Links", id: "using-code-and-links" },
      { level: 2, text: "Café & Setup", id: "café-setup-2" },
    ]);

    const { container } = render(
      <StrictMode>
        <MarkdownViewer content={markdown} />
      </StrictMode>
    );
    const renderedIds = Array.from(container.querySelectorAll("h1, h2, h3")).map((el) => el.id);
    expect(renderedIds).toEqual(extracted.map((h) => h.id));
  });

  it("preserves heading DOM node identity across parent re-renders with identical content", () => {
    const md = "# Title\n\n## Section A\n";
    const { container, rerender } = render(<MarkdownViewer content={md} className="p-4" />);
    const firstH2 = container.querySelector("h2");
    rerender(<MarkdownViewer content={md} className="p-4" />);
    expect(container.querySelector("h2")).toBe(firstH2);
  });
});

describe("MarkdownEditor insertAtLineStart", () => {
  it("inserts prefix on line 1 at cursor 0 even when content starts with a newline", () => {
    const onChange = vi.fn();
    render(<MarkdownEditor content={"\nsecond line"} onChange={onChange} />);

    const textarea = screen.getByPlaceholderText("Start typing your markdown...") as HTMLTextAreaElement;
    textarea.setSelectionRange(0, 0);

    fireEvent.click(screen.getByRole("button", { name: "Insert heading" }));
    expect(onChange).toHaveBeenCalledWith("## \nsecond line");
  });
});

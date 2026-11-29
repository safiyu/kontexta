// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { MarkdownViewer, createHeadingSlugger } from "./markdown-viewer";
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

// @vitest-environment jsdom
import { render, cleanup } from "@testing-library/react";
import { describe, it, expect, afterEach } from "vitest";
import { MarkdownViewer } from "./markdown-viewer";

afterEach(() => cleanup());

const rootOf = (container: HTMLElement) => container.firstElementChild as HTMLElement;

describe("MarkdownViewer width", () => {
  it("defaults to the 74ch column", () => {
    const { container } = render(<MarkdownViewer content="# Hi" />);
    expect(rootOf(container).className).toContain("max-w-[74ch]");
  });

  it("readable uses 100ch", () => {
    const { container } = render(<MarkdownViewer content="# Hi" width="readable" />);
    expect(rootOf(container).className).toContain("max-w-[100ch]");
    expect(rootOf(container).className).not.toContain("max-w-[74ch]");
  });

  it("full removes the cap", () => {
    const { container } = render(<MarkdownViewer content="# Hi" width="full" />);
    expect(rootOf(container).className).toContain("max-w-none");
    expect(rootOf(container).className).not.toContain("max-w-[74ch]");
  });
});

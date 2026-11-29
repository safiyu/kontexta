// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { FileList } from "./file-list";

afterEach(() => cleanup());

function makeFiles(count: number) {
  return Array.from({ length: count }, (_, idx) => {
    const id = idx + 1;
    const ts = new Date(Date.UTC(2026, 0, 1, 0, 0, count - idx)).toISOString();
    return {
      id,
      path: `/kb/knowledge/notes/note-${id}.md`,
      title: `Note Item ${id}`,
      updated_at: ts,
      created_at: ts,
      est_tokens: 42,
      favorite: false,
      tags: [],
      content_class: "note" as const,
    };
  });
}

describe("FileList incremental windowing", () => {
  it("caps initial render at 150 items and expands when clicking Show more", () => {
    const files = makeFiles(175);
    render(
      <FileList
        files={files}
        selectedFileId={null}
        onSelectFile={vi.fn()}
        sortBy="updated_at"
        onSortChange={vi.fn()}
        selectedFolder={null}
        selectedProject={null}
        selectedSection="knowledge"
        onRefresh={vi.fn()}
        onNewFile={vi.fn()}
      />
    );

    expect(screen.getByText("Note Item 1")).toBeTruthy();
    expect(screen.getByText("Note Item 150")).toBeTruthy();
    expect(screen.queryByText("Note Item 151")).toBeNull();

    const showMoreBtn = screen.getByRole("button", { name: /Show more \(25 remaining\)/i });
    fireEvent.click(showMoreBtn);

    expect(screen.getByText("Note Item 151")).toBeTruthy();
    expect(screen.getByText("Note Item 175")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Show more/i })).toBeNull();
  });
});

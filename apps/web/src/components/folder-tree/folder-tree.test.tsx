// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { FolderTree } from "./folder-tree";

afterEach(() => {
  cleanup();
});

const baseProps = {
  projects: [],
  projectFiles: [],
  knowledgeFiles: [
    { id: 1, path: "/kb/journal/demo/2026-11.md", title: "Session Summary", content_class: "journal" as const },
    { id: 2, path: "/kb/knowledge/notes/arch.md", title: "Architecture", content_class: "note" as const },
  ],
  selectedProjectId: null,
  selectedSection: "knowledge" as const,
  selectedFolder: null,
  selectedTag: null,
  tags: [],
  projectFolders: [],
  knowledgeFolders: ["journal/demo", "knowledge/notes"],
  projectBasePath: "",
  knowledgeBasePath: "/kb",
  onSelectProject: vi.fn(),
  onSelectKnowledge: vi.fn(),
  onSelectFavorites: vi.fn(),
  onSelectTag: vi.fn(),
  onSelectKnowledgeFolder: vi.fn(),
  onSelectFolder: vi.fn(),
  onSelectFile: vi.fn(),
  onCreateBucketFolder: vi.fn(),
};

describe("FolderTree journal escape hatch", () => {
  it("hides the Journal bucket by default and does not demote it to legacy", () => {
    const onToggleShowJournal = vi.fn();
    render(
      <FolderTree
        {...baseProps}
        showJournal={false}
        onToggleShowJournal={onToggleShowJournal}
      />
    );

    expect(screen.getByLabelText("New subfolder inside knowledge")).toBeTruthy();
    expect(screen.getByLabelText("New subfolder inside mermaid")).toBeTruthy();
    expect(screen.getByLabelText("New subfolder inside html")).toBeTruthy();
    expect(screen.queryByText("journal (legacy)")).toBeNull();
    // Only the header escape-hatch toggle should say Journal, not a bucket row
    expect(screen.queryByLabelText("New subfolder inside journal")).toBeNull();

    const toggle = screen.getByRole("button", { name: "Show journal" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(onToggleShowJournal).toHaveBeenCalledTimes(1);
  });

  it("renders the Journal bucket after Knowledge, Mermaid, and HTML when showJournal is true", () => {
    render(
      <FolderTree
        {...baseProps}
        showJournal={true}
        onToggleShowJournal={vi.fn()}
      />
    );

    const toggle = screen.getByRole("button", { name: "Hide journal" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    const addButtons = screen.getAllByLabelText(/New subfolder inside /);
    expect(addButtons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "New subfolder inside knowledge",
      "New subfolder inside mermaid",
      "New subfolder inside html",
      "New subfolder inside journal",
    ]);
  });
});

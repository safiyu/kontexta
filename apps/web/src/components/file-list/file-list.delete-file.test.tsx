// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { FileList } from "./file-list";

afterEach(() => cleanup());

describe("FileList item delete confirmation", () => {
  it("opens a confirmation dialog instead of deleting immediately on hover delete click", async () => {
    const onDeleteFile = vi.fn().mockResolvedValue(undefined);
    render(
      <FileList
        files={[
          {
            id: 77,
            path: "/kb/knowledge/notes/spec.md",
            title: "System Spec",
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
            content_class: "note",
          },
        ]}
        selectedFileId={null}
        onSelectFile={vi.fn()}
        sortBy="updated_at"
        onSortChange={vi.fn()}
        selectedFolder={null}
        selectedProject={null}
        selectedSection="knowledge"
        onRefresh={vi.fn()}
        onNewFile={vi.fn()}
        onDeleteFile={onDeleteFile}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete file" }));
    expect(onDeleteFile).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("System Spec")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(onDeleteFile).toHaveBeenCalledWith(77);
    });
  });
});

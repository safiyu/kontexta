// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { HarvestActionsResult, HarvestedItem } from "kxta-core";
import { ActionsClient } from "./actions-client";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => "/actions",
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "dark", setTheme: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

function makeItem(overrides: Partial<HarvestedItem> = {}): HarvestedItem {
  return {
    item_key: "1:hash-open-task:0",
    file_id: 1,
    file_title: "Launch Plan",
    file_path: "knowledge/notes/launch.md",
    project_id: null,
    project_name: null,
    content_class: "note",
    tags: [],
    line: 5,
    line_hash: "hash-open-task",
    occurrence: 0,
    kind: "action",
    status: "open",
    source: "checkbox",
    marker: null,
    text: "Ship onboarding checklist",
    raw_line: "- [ ] Ship onboarding checklist",
    section: "Next Steps",
    owners: ["alex"],
    due_date: null,
    priority: null,
    is_overdue: false,
    is_stale: false,
    age_days: 2,
    dismissed: false,
    dismissed_reason: null,
    file_updated_at: "2026-12-05T10:00:00Z",
    ...overrides,
  };
}

function makeResult(items: HarvestedItem[]): HarvestActionsResult {
  let open_actions = 0;
  let open_questions = 0;
  let done_total = 0;
  let dismissed_total = 0;
  let overdue_total = 0;
  let stale_total = 0;
  let attention_total = 0;
  for (const item of items) {
    if (item.status === "open") {
      if (item.kind === "question") open_questions++;
      else open_actions++;
      if (item.is_overdue) overdue_total++;
      if (item.is_stale) stale_total++;
      if (item.is_overdue || item.is_stale) attention_total++;
    } else if (item.status === "done") {
      done_total++;
    } else if (item.status === "dismissed") {
      dismissed_total++;
    }
  }
  return {
    items,
    summary: {
      total_scanned_files: 4,
      open_total: open_actions + open_questions,
      open_actions,
      open_questions,
      done_total,
      dismissed_total,
      overdue_total,
      stale_total,
      attention_total,
    },
    facets: {
      owners: [{ name: "alex", count: 1 }],
      tags: [],
      projects: [{ id: null, name: "Knowledge Base", count: items.length }],
    },
  };
}

beforeEach(() => {
  mockPush.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ActionsClient UX", () => {
  it("shows plain-English onboarding empty state with Markdown example when vault has zero items", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify(makeResult([])), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    );

    render(<ActionsClient />);

    await waitFor(() => {
      expect(screen.getByText("No tasks or open questions found yet")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Copy example" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Vault" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Also scan Journals" })).toBeTruthy();
  });

  it("switches cleanly between status tabs and toggles the How it works guide", async () => {
    const items = [
      makeItem({ item_key: "1:a:0", text: "Open fresh task" }),
      makeItem({
        item_key: "1:b:0",
        text: "Overdue API audit",
        kind: "question",
        is_overdue: true,
        due_date: "2026-12-01",
      }),
      makeItem({ item_key: "1:c:0", status: "done", text: "Already completed item" }),
      makeItem({
        item_key: "1:d:0",
        status: "dismissed",
        dismissed: true,
        text: "Hidden backlog item",
      }),
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify(makeResult(items)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    );

    render(<ActionsClient />);

    await waitFor(() => expect(screen.getByText("Open fresh task")).toBeTruthy());
    expect(screen.queryByText("Already completed item")).toBeNull();
    expect(screen.queryByText("Hidden backlog item")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "How it works" }));
    expect(screen.getByText("Tasks detected")).toBeTruthy();
    expect(screen.getByText("Questions detected")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Needs Attention/ }));
    expect(screen.getByText("Overdue API audit")).toBeTruthy();
    expect(screen.queryByText("Open fresh task")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Completed/ }));
    expect(screen.getByText("Already completed item")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Hidden/ }));
    expect(screen.getByText("Hidden backlog item")).toBeTruthy();
  });

  it("supports completing, hiding, and clearing active search filters", async () => {
    const items = [
      makeItem({ item_key: "1:a:0", file_id: 1, line: 5, line_hash: "hash-a", text: "Task Alpha" }),
      makeItem({ item_key: "1:b:0", file_id: 1, line: 9, line_hash: "hash-b", text: "Task Beta" }),
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/actions/resolve")) {
        return new Response(JSON.stringify({ updated: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(makeResult(items)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ActionsClient />);
    await waitFor(() => expect(screen.getByText("Task Alpha")).toBeTruthy());

    // Search to zero results and clear filters
    const searchInput = screen.getByPlaceholderText("Search items, notes, @owner...");
    fireEvent.change(searchInput, { target: { value: "does-not-exist" } });
    expect(screen.getByText("No items match your filters")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear all filters" }));
    expect(screen.getByText("Task Alpha")).toBeTruthy();

    // Complete first item
    const completeBtns = screen.getAllByRole("button", { name: "Mark item complete" });
    fireEvent.click(completeBtns[0]);
    await waitFor(() => {
      const resolveCall = fetchMock.mock.calls.find(([u]) => String(u) === "/api/actions/resolve");
      expect(resolveCall).toBeTruthy();
      expect(JSON.parse(String(resolveCall![1]?.body))).toEqual({
        operation: "complete",
        file_id: 1,
        line: 5,
        line_hash: "hash-a",
        answer: undefined,
      });
    });

    // Hide second item
    const hideBtns = screen.getAllByRole("button", { name: "Hide" });
    fireEvent.click(hideBtns[1]);
    await waitFor(() => {
      const dismissCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u) === "/api/actions/resolve" && String(i?.body).includes("dismiss"),
      );
      expect(dismissCall).toBeTruthy();
      expect(JSON.parse(String(dismissCall![1]?.body))).toEqual({
        operation: "dismiss",
        item_key: "1:b:0",
        reason: undefined,
      });
    });
  });

  it("opens full Markdown context drawer on clicking an action, highlights Source line, refreshes on Mark Done, and closes on Escape", async () => {
    const items = [
      makeItem({
        item_key: "1:a:0",
        file_id: 1,
        file_title: "Launch Plan",
        line: 5,
        line_hash: "hash-a",
        section: "Next Steps",
        text: "Ship onboarding checklist",
      }),
    ];

    let noteContent = [
      "# Launch Plan",
      "",
      "Background rationale for the launch.",
      "",
      "## Next Steps",
      "- [ ] Ship onboarding checklist @alex",
    ].join("\n");

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/files/1") {
        return new Response(JSON.stringify({ id: 1, title: "Launch Plan", content: noteContent }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/actions/resolve")) {
        noteContent = noteContent.replace("- [ ] Ship", "- [x] Ship");
        items[0] = { ...items[0], item_key: "1:hash-done:0", status: "done", line_hash: "hash-done" };
        return new Response(JSON.stringify({ updated: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(makeResult(items)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<ActionsClient />);
    const actionBtn = await waitFor(() => screen.getByRole("button", { name: "Ship onboarding checklist" }));
    fireEvent.click(actionBtn);

    const dialog = await waitFor(() => screen.getByRole("dialog", { name: "Note context: Launch Plan" }));
    expect(dialog).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("Background rationale for the launch.")).toBeTruthy();
    });

    // Switch to Source tab and confirm line 5 is highlighted
    fireEvent.click(screen.getByRole("tab", { name: /Source · L5/ }));
    const targetLine = document.querySelector('[data-source-line="5"]');
    expect(targetLine).not.toBeNull();
    expect(targetLine?.className).toContain("bg-[var(--accent-soft)]");

    // Mark Done inside the drawer -> resolves, refreshes /api/files/1, and stays in Source view even when item_key changes
    fireEvent.click(screen.getByRole("button", { name: "Mark Done" }));
    await waitFor(() => {
      const fileCalls = fetchMock.mock.calls.filter(([u]) => String(u) === "/api/files/1");
      expect(fileCalls.length).toBeGreaterThanOrEqual(2);
      expect(screen.getByRole("tab", { name: /Source · L5/ }).getAttribute("aria-selected")).toBe("true");
    });

    // Escape closes the drawer
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { WelcomeBanner } from "./welcome-banner";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

beforeEach(() => {
  mockPush.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("WelcomeBanner", () => {
  it("renders recent files, quick actions, and clickable Edit Profile / Calendar CTAs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          today: "2026-11-29",
          profile: { exists: true, name: "Safiyu", emptySections: ["Vision"], daysSinceUpdate: 1 },
          upcoming: [],
          conflicts: [],
          stats: {
            total_files: 120,
            kb_files: 45,
            project_files: 75,
            project_count: 3,
            tag_count: 14,
            total_content_bytes: 512000,
            est_tokens: 128000,
            db_size_bytes: 2 * 1024 * 1024,
            open_actions: 4,
            open_questions: 2,
            open_total: 6,
          },
        }),
      })
    );

    const onSelectFile = vi.fn();
    const onNewFile = vi.fn();
    const onOpenProfile = vi.fn();

    render(
      <WelcomeBanner
        recentFiles={[
          { id: 42, title: "Architecture Spec", path: "/kb/knowledge/dictionary/arch.md", content_class: "dictionary" },
        ]}
        onSelectFile={onSelectFile}
        onNewFile={onNewFile}
        onOpenProfile={onOpenProfile}
        unresolvedConflicts={2}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Safiyu/)).toBeTruthy();
    });

    expect(screen.getByText("2 unresolved")).toBeTruthy();
    expect(screen.getByTestId("welcome-context-stats")).toBeTruthy();
    expect(screen.getByText("120")).toBeTruthy();
    expect(screen.getByText("128.0k tokens")).toBeTruthy();
    expect(screen.getByText("2.0 MB")).toBeTruthy();
    expect(screen.getByText("6 open")).toBeTruthy();

    fireEvent.click(screen.getByText("Architecture Spec"));
    expect(onSelectFile).toHaveBeenCalledWith(42);

    fireEvent.click(screen.getByRole("button", { name: /New File/i }));
    expect(onNewFile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Edit Profile/i }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Event/i }));
    expect(mockPush).toHaveBeenCalledWith("/calendar");
  });
});

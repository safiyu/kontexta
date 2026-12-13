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

function mockWelcomeFetch(overrides: Record<string, unknown> = {}) {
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
        ...overrides,
      }),
    }),
  );
}

describe("WelcomeBanner", () => {
  it("renders recent files, quick actions, and clickable Edit Profile / Calendar CTAs", async () => {
    mockWelcomeFetch();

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
    expect(screen.queryByRole("button", { name: /Search vault/i })).toBeNull();

    fireEvent.click(screen.getByText("Architecture Spec"));
    expect(onSelectFile).toHaveBeenCalledWith(42);

    fireEvent.click(screen.getByRole("button", { name: /New File/i }));
    expect(onNewFile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Edit Profile/i }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /\+ Add Event/i }));
    expect(mockPush).toHaveBeenCalledWith("/calendar");
  });

  it("uses the wide Mission Control container and triggers onSearch when provided", async () => {
    mockWelcomeFetch();
    const onSearch = vi.fn();

    render(<WelcomeBanner onSearch={onSearch} />);

    await waitFor(() => {
      expect(screen.getByTestId("welcome-mission-control")).toBeTruthy();
    });

    const container = screen.getByTestId("welcome-mission-control");
    expect(container.className).toContain("max-w-[1600px]");
    expect(container.className).not.toContain("max-w-3xl");

    const searchBtn = screen.getByRole("button", { name: /Search vault/i });
    fireEvent.click(searchBtn);
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it("routes Needs Attention shortcuts to actions, conflicts, hygiene, and brain", async () => {
    mockWelcomeFetch();

    render(<WelcomeBanner unresolvedConflicts={0} />);

    await waitFor(() => {
      expect(screen.getByText("All clear")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Actions & Questions/i }));
    expect(mockPush).toHaveBeenLastCalledWith("/actions");

    fireEvent.click(screen.getByRole("button", { name: /Sync Conflicts/i }));
    expect(mockPush).toHaveBeenLastCalledWith("/conflicts");

    fireEvent.click(screen.getByRole("button", { name: /Knowledge Hygiene/i }));
    expect(mockPush).toHaveBeenLastCalledWith("/hygiene");

    fireEvent.click(screen.getByRole("button", { name: /Brain & Sync/i }));
    expect(mockPush).toHaveBeenLastCalledWith("/brain");
  });

  it("shows upcoming overlap badges and calendar conflict details with Resolve in Calendar CTA", async () => {
    mockWelcomeFetch({
      upcoming: [
        {
          id: 10,
          title: "Architecture Review",
          starts_at: "2026-12-14T14:00:00Z",
          ends_at: "2026-12-14T15:00:00Z",
          entity_id: 1,
          entity_name: "Engineering",
        },
        {
          id: 11,
          title: "Release Sync",
          starts_at: "2026-12-15T10:00:00Z",
          ends_at: "2026-12-15T10:30:00Z",
          entity_id: 2,
          entity_name: "Core",
        },
      ],
      conflicts: [
        {
          kind: "overlap",
          reason: "Same time window",
          event_a: { id: 10, title: "Architecture Review", starts_at: "2026-12-14T14:00:00Z", entity_name: "Engineering" },
          event_b: { id: 12, title: "Dentist", starts_at: "2026-12-14T14:30:00Z", entity_name: "Personal" },
        },
      ],
    });

    render(<WelcomeBanner />);

    await waitFor(() => {
      expect(screen.getByText("1 conflict")).toBeTruthy();
    });

    expect(screen.getByText("Overlap")).toBeTruthy();
    expect(screen.getByText("Same time window")).toBeTruthy();
    expect(screen.getByText("Release Sync")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Resolve in Calendar/i }));
    expect(mockPush).toHaveBeenCalledWith("/calendar");
  });

  it("renders 0% width segments on the composition bar when the vault is empty", async () => {
    mockWelcomeFetch({
      stats: {
        total_files: 0,
        kb_files: 0,
        project_files: 0,
        project_count: 0,
        tag_count: 0,
        total_content_bytes: 0,
        est_tokens: 0,
        db_size_bytes: 0,
        open_actions: 0,
        open_questions: 0,
        open_total: 0,
      },
    });

    render(<WelcomeBanner />);

    await waitFor(() => {
      expect(screen.getByTestId("vault-bar-kb")).toBeTruthy();
    });

    expect((screen.getByTestId("vault-bar-kb") as HTMLElement).style.width).toBe("0%");
    expect((screen.getByTestId("vault-bar-project") as HTMLElement).style.width).toBe("0%");
  });
});

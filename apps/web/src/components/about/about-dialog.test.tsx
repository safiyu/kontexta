// @vitest-environment jsdom
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AboutDialog } from "./about-dialog";

const SAMPLE_ABOUT = {
  name: "Kontexta",
  author: "Safiyu",
  version: "8.2.3",
  license: "Apache-2.0",
  changelog: "## 8.2.3\n- Test",
  totalReleases: 30,
  links: {
    github: "https://github.com/safiyu/kontexta",
    releases: "https://github.com/safiyu/kontexta/releases",
    issues: "https://github.com/safiyu/kontexta/issues",
  },
  releases: [
    {
      version: "8.2.3",
      date: "2026-12-06",
      raw: "",
      groups: [
        {
          category: "Changed",
          items: [
            { title: "SQLite json_each queries", body: "Constant prepared statements for tag lookups.", raw: "" },
          ],
        },
        {
          category: "Added",
          items: [
            { title: "Two-pane Release Notes UI", body: "Browse, search, and filter updates in `AboutDialog`.", raw: "" },
          ],
        },
      ],
    },
    {
      version: "8.2.1",
      date: "2026-12-06",
      raw: "## 8.2.1 (2026-12-06)\n\n### Fixed\n- Normalized path.join assertions.",
      groups: [
        {
          category: "Fixed",
          items: [
            { title: "Windows CI path separator", body: "Normalized path.join assertions.", raw: "" },
          ],
        },
        {
          category: "Breaking",
          items: [
            { title: "Dropped Node 20", body: "Requires Node >= 22.5.", raw: "" },
          ],
        },
      ],
    },
  ],
};

beforeEach(() => {
  global.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => SAMPLE_ABOUT,
  })) as any;
});

afterEach(() => {
  cleanup();
});

describe("AboutDialog", () => {
  it("loads /api/about, displays installed version badge and release cards cleanly", async () => {
    render(<AboutDialog open onClose={() => {}} />);

    await waitFor(() => expect(screen.getByText("Release v8.2.3")).toBeTruthy());
    expect(screen.getByText("Two-pane Release Notes UI")).toBeTruthy();
    expect(screen.getByText("SQLite json_each queries")).toBeTruthy();
    expect(screen.getByText(/Showing 2 of 30 releases/i)).toBeTruthy();
  });

  it("switches releases from the sidebar and supports search + category filters (including Breaking)", async () => {
    render(<AboutDialog open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("Release v8.2.3")).toBeTruthy());

    fireEvent.click(screen.getByRole("tab", { name: /v8\.2\.1/i }));
    expect(screen.getByText("Release v8.2.1")).toBeTruthy();
    expect(screen.getByText("Windows CI path separator")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Fixed" }));
    expect(screen.getByText("Windows CI path separator")).toBeTruthy();
    expect(screen.queryByText("Two-pane Release Notes UI")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Breaking" }));
    expect(screen.getByText("Dropped Node 20")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Search changelog"), { target: { value: "json_each" } });
    expect(screen.getByText(/No changelog entries match your filter/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("SQLite json_each queries")).toBeTruthy();
  });

  it("shows honest error state on failed fetch and recovers on Retry", async () => {
    let calls = 0;
    global.fetch = vi.fn(async () => {
      calls++;
      if (calls === 1) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, json: async () => SAMPLE_ABOUT };
    }) as any;

    render(<AboutDialog open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("HTTP 500"));
    expect(screen.queryByText(/No local changelog found/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Release v8.2.3")).toBeTruthy());
  });

  it("copies the installed version and release notes on click", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<AboutDialog open onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("Release v8.2.3")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Copy version" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("8.2.3"));

    fireEvent.click(screen.getByRole("tab", { name: /v8\.2\.1/i }));
    fireEvent.click(screen.getByRole("button", { name: "Copy notes for v8.2.1" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SAMPLE_ABOUT.releases[1].raw));
  });
});

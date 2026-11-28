// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { OnboardModal } from "./onboard-modal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("OnboardModal AGENTS.md support", () => {
  it("defaults to universal AGENTS.md (generic) and submits targetAgent='generic'", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ written: [{ path: "AGENTS.md", action: "created" }] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const onOnboarded = vi.fn();
    const onClose = vi.fn();

    render(
      <OnboardModal
        isOpen
        onClose={onClose}
        projectId={5}
        projectName="my-app"
        onOnboarded={onOnboarded}
      />
    );

    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("generic");
    expect(screen.getByText("AGENTS.md")).toBeTruthy();

    // Switching to OpenCode or Windsurf also resolves to AGENTS.md
    fireEvent.change(select, { target: { value: "opencode" } });
    expect(screen.getByText("AGENTS.md")).toBeTruthy();

    fireEvent.change(select, { target: { value: "generic" } });
    fireEvent.click(screen.getByRole("button", { name: "Onboard agent" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/projects/5/onboard",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ targetAgent: "generic" }),
        })
      );
      expect(onOnboarded).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

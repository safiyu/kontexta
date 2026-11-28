// @vitest-environment jsdom
import { useEffect, useState } from "react";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { ThreePane } from "./three-pane";

vi.mock("@/hooks/use-media-query", () => ({
  useMediaQuery: () => false,
}));

afterEach(() => {
  cleanup();
});

function StatefulRightProbe({ onMount }: { onMount: () => void }) {
  const [draft, setDraft] = useState("unsaved edit");
  useEffect(() => {
    onMount();
  }, [onMount]);
  return (
    <input
      aria-label="Draft probe"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
    />
  );
}

describe("ThreePane mobile/desktop continuity", () => {
  it("keeps the right pane mounted across desktop/phone switches and mobile tab changes", () => {
    const onMount = vi.fn();

    const { rerender } = render(
      <ThreePane
        isPhone={false}
        mobileTab="files"
        left={<div>Tree</div>}
        middle={<div>List</div>}
        right={<StatefulRightProbe onMount={onMount} />}
      />
    );

    const input = screen.getByLabelText("Draft probe") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "edited draft" } });
    expect(onMount).toHaveBeenCalledTimes(1);

    // Switch to phone + browse tab
    rerender(
      <ThreePane
        isPhone={true}
        mobileTab="browse"
        left={<div>Tree</div>}
        middle={<div>List</div>}
        right={<StatefulRightProbe onMount={onMount} />}
      />
    );
    expect(onMount).toHaveBeenCalledTimes(1);

    // Switch to phone + read tab -> state is preserved
    rerender(
      <ThreePane
        isPhone={true}
        mobileTab="read"
        left={<div>Tree</div>}
        middle={<div>List</div>}
        right={<StatefulRightProbe onMount={onMount} />}
      />
    );
    expect(onMount).toHaveBeenCalledTimes(1);
    expect((screen.getByLabelText("Draft probe") as HTMLInputElement).value).toBe("edited draft");
  });
});

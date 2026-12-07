// @vitest-environment jsdom
import { render, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HtmlViewer, buildReportSrcDoc } from "./html-viewer";

const theme = vi.hoisted(() => ({ current: "dark" as string | undefined }));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: theme.current }),
}));

beforeEach(() => {
  theme.current = "dark";
});

afterEach(() => cleanup());

const frameOf = (container: HTMLElement) => container.querySelector("iframe") as HTMLIFrameElement;
const isDarkRoot = (frame: HTMLIFrameElement) => frame.contentDocument!.documentElement.classList.contains("kx-dark");

describe("buildReportSrcDoc", () => {
  it("marks the root dark only when dark", () => {
    const dark = buildReportSrcDoc("<p>x</p>", true);
    const light = buildReportSrcDoc("<p>x</p>", false);
    expect(dark).toContain('<html class="kx-dark">');
    expect(light).not.toContain('class="kx-dark"');
    for (const doc of [dark, light]) {
      expect(doc).toContain("html{background:#fff}");
      expect(doc).toContain("html.kx-dark{filter:invert(1) hue-rotate(180deg)}");
      expect(doc).toContain("html.kx-dark img");
    }
  });
});

describe("buildReportSrcDoc media re-inversion", () => {
  it("does not re-invert picture, so its img is not inverted three times", () => {
    expect(buildReportSrcDoc("<p>x</p>", true)).not.toContain("kx-dark picture");
  });

  it("leaves a nested svg alone so it is not inverted twice", () => {
    expect(buildReportSrcDoc("<p>x</p>", true)).toContain("html.kx-dark svg svg{filter:none}");
  });
});

describe("buildReportSrcDoc full width", () => {
  it("adds kx-full to the root only when full, alongside kx-dark", () => {
    expect(buildReportSrcDoc("<p>x</p>", false, true)).toContain('<html class="kx-full">');
    expect(buildReportSrcDoc("<p>x</p>", true, true)).toContain('<html class="kx-dark kx-full">');
    expect(buildReportSrcDoc("<p>x</p>", true)).toContain('<html class="kx-dark">');
    expect(buildReportSrcDoc("<p>x</p>", false)).toContain("<html>");
  });

  it("lifts the report's own max-width on its top-level elements when full", () => {
    expect(buildReportSrcDoc("<p>x</p>", false, true)).toContain("html.kx-full body>*{max-width:none!important}");
  });
});

describe("HtmlViewer dark view", () => {
  it("renders a kx-dark srcdoc in the dark theme", () => {
    const { container } = render(<HtmlViewer html="<p>x</p>" />);
    expect(frameOf(container).getAttribute("srcdoc")).toContain('class="kx-dark"');
  });

  it("renders a plain srcdoc in the light theme", () => {
    theme.current = "light";
    const { container } = render(<HtmlViewer html="<p>x</p>" />);
    expect(frameOf(container).getAttribute("srcdoc")).not.toContain('class="kx-dark"');
  });

  it("treats an undefined theme as dark", () => {
    theme.current = undefined;
    const { container } = render(<HtmlViewer html="<p>x</p>" />);
    expect(frameOf(container).getAttribute("srcdoc")).toContain('class="kx-dark"');
  });

  it("keeps srcdoc and syncs the class when the theme switches", () => {
    const { container, rerender } = render(<HtmlViewer html="<p>x</p>" />);
    const before = frameOf(container).getAttribute("srcdoc");
    theme.current = "light";
    rerender(<HtmlViewer html="<p>x</p>" />);
    expect(frameOf(container).getAttribute("srcdoc")).toBe(before);
    expect(isDarkRoot(frameOf(container))).toBe(false);
    theme.current = "dark";
    rerender(<HtmlViewer html="<p>x</p>" />);
    expect(isDarkRoot(frameOf(container))).toBe(true);
  });

  it("lets the dark prop override the app theme", () => {
    const { container } = render(<HtmlViewer html="<p>x</p>" dark={false} />);
    expect(frameOf(container).getAttribute("srcdoc")).not.toContain('class="kx-dark"');
  });

  it("darkens in the light theme when dark is true", () => {
    theme.current = "light";
    const { container } = render(<HtmlViewer html="<p>x</p>" dark />);
    expect(frameOf(container).getAttribute("srcdoc")).toContain('class="kx-dark"');
  });

  it("keeps srcdoc and syncs the class when the dark prop flips", () => {
    const { container, rerender } = render(<HtmlViewer html="<p>x</p>" dark />);
    const before = frameOf(container).getAttribute("srcdoc");
    rerender(<HtmlViewer html="<p>x</p>" dark={false} />);
    expect(frameOf(container).getAttribute("srcdoc")).toBe(before);
    expect(isDarkRoot(frameOf(container))).toBe(false);
    rerender(<HtmlViewer html="<p>x</p>" dark />);
    expect(isDarkRoot(frameOf(container))).toBe(true);
  });

  it("renders kx-full when full is set and syncs it without reloading", () => {
    const isFullRoot = (frame: HTMLIFrameElement) => frame.contentDocument!.documentElement.classList.contains("kx-full");
    const { container, rerender } = render(<HtmlViewer html="<p>x</p>" dark={false} full />);
    const before = frameOf(container).getAttribute("srcdoc");
    expect(before).toContain('<html class="kx-full">');
    rerender(<HtmlViewer html="<p>x</p>" dark={false} full={false} />);
    expect(frameOf(container).getAttribute("srcdoc")).toBe(before);
    expect(isFullRoot(frameOf(container))).toBe(false);
    rerender(<HtmlViewer html="<p>x</p>" dark={false} full />);
    expect(isFullRoot(frameOf(container))).toBe(true);
  });

  it("keeps the sandbox exactly allow-same-origin", () => {
    const { container } = render(<HtmlViewer html="<p>x</p>" />);
    expect(frameOf(container).getAttribute("sandbox")).toBe("allow-same-origin");
  });
});

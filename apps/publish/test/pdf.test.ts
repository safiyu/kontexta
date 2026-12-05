import { describe, it, expect } from "vitest";
import { renderMarkdownToPdf } from "../src/render/pdf.js";

const MAGIC = "%PDF-";
// Minimal valid 1x1 transparent PNG
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("renderMarkdownToPdf", () => {
  it("produces a valid PDF for plain markdown", async () => {
    const buf = await renderMarkdownToPdf("# Hello\n\nsome body text");
    expect(buf.byteLength).toBeGreaterThan(500);
    expect(buf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);
  });

  it("embeds glyphs missing from pdfmake's bundled Roboto (arrows, checkmarks)", async () => {
    const md = "Steps: click → drag ← done ✓ (fail ✗). Also ↑ ↓ ⇒.";
    const buf = await renderMarkdownToPdf(md);
    expect(buf.byteLength).toBeGreaterThan(500);
    expect(buf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);
    expect(buf.toString("latin1")).toMatch(/DejaVuSans/);
  });

  it("routes code and pre blocks to a monospace font subset", async () => {
    const md = "Some `inline` text.\n\n```ts\nconst x = 1;\n  const y = 2;\n```\n";
    const buf = await renderMarkdownToPdf(md);
    expect(buf.toString("latin1")).toMatch(/DejaVuSansMono/);
  });

  it("renders tables, blockquotes, callouts, task lists, links, and dividers cleanly", async () => {
    const md = [
      "# Architecture Spec",
      "",
      "See [Kontexta](https://kontexta.dev) and `files_search`.",
      "",
      "> Regular quote line",
      "",
      "> [!IMPORTANT]",
      "> Never commit secrets to markdown.",
      "",
      "- [x] Verify tables",
      "- [ ] Verify callouts",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| Value 1 | Value 2 |",
      "",
      "---",
      "",
      "### Subheading",
    ].join("\n");

    const buf = await renderMarkdownToPdf(md, { title: "Architecture Spec", theme: "light" });
    expect(buf.byteLength).toBeGreaterThan(1500);
    expect(buf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);
  });

  it("supports dark theme matching Blueprint x Ember viewer", async () => {
    const buf = await renderMarkdownToPdf("# Dark Spec\n\nBody with `token`.\n\n> [!NOTE]\n> Works in dark mode.", {
      title: "Dark Spec",
      theme: "dark",
    });
    expect(buf.byteLength).toBeGreaterThan(1000);
    expect(buf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);
  });

  it("renders mermaid diagrams without zoom-bar UI chrome and embeds pre-rendered PNGs", async () => {
    const md = "# System\n\n```mermaid\nflowchart LR\n  A --> B\n```\n";

    // Fallback (no PNG passed): clean diagram card, no zoom buttons leaked
    const fallbackBuf = await renderMarkdownToPdf(md);
    expect(fallbackBuf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);
    expect(fallbackBuf.toString("latin1")).not.toContain("zoomDiagram");

    // Pre-rendered PNG passed via mermaidImages
    const withPngBuf = await renderMarkdownToPdf(md, {
      mermaidImages: { "0": TINY_PNG_DATA_URL },
    });
    expect(withPngBuf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);

    // Invalid/untrusted URI ignored safely without throwing
    const badImgBuf = await renderMarkdownToPdf("flowchart LR\n  A --> B\n", {
      isMermaidFile: true,
      mermaidImages: { "0": "https://evil.example/ssrf.png" },
    });
    expect(badImgBuf.toString("latin1", 0, MAGIC.length)).toBe(MAGIC);
  });
});

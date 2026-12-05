"use client";

/**
 * Extract raw Mermaid fenced block sources from markdown using CommonMark
 * fence rules (matching `markdown-it` 1:1, ignoring inner fences inside outer
 * code blocks), or treat the full file as a single diagram for `.mmd` files.
 */
export function extractMermaidBlocks(content: string, isMermaidFile: boolean): string[] {
  if (isMermaidFile) {
    const trimmed = content.trim();
    return trimmed ? [trimmed] : [];
  }

  const blocks: string[] = [];
  const lines = content.split(/\r?\n/);
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let isMermaidFence = false;
  let buffer: string[] = [];

  for (const line of lines) {
    if (!fenceChar) {
      const openMatch = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
      if (!openMatch) continue;
      const marker = openMatch[1];
      const info = openMatch[2].trim();
      // CommonMark: backtick fence info strings cannot contain backticks
      if (marker[0] === "`" && info.includes("`")) continue;
      fenceChar = marker[0] as "`" | "~";
      fenceLen = marker.length;
      const lang = info.split(/\s+/)[0]?.toLowerCase() ?? "";
      isMermaidFence = lang === "mermaid";
      buffer = [];
    } else {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        if (isMermaidFence) {
          blocks.push(buffer.join("\n"));
        }
        fenceChar = null;
        fenceLen = 0;
        isMermaidFence = false;
        buffer = [];
      } else if (isMermaidFence) {
        buffer.push(line);
      }
    }
  }

  // Unclosed Mermaid fence at EOF is closed implicitly in CommonMark
  if (fenceChar && isMermaidFence) {
    blocks.push(buffer.join("\n"));
  }

  return blocks;
}

const MAX_CANVAS_DIM = 4096;
const SVG_LOAD_TIMEOUT_MS = 5000;

async function svgToPngDataUrl(svgString: string, theme: "light" | "dark"): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const doc = new DOMParser().parseFromString(svgString, "image/svg+xml");
  const svgEl =
    doc.documentElement.tagName.toLowerCase() === "svg"
      ? (doc.documentElement as unknown as SVGSVGElement)
      : null;
  if (!svgEl) return null;

  let width = 800;
  let height = 520;
  const viewBox = svgEl.viewBox?.baseVal;
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    width = viewBox.width;
    height = viewBox.height;
  } else {
    const attrW = parseFloat(svgEl.getAttribute("width") || "");
    const attrH = parseFloat(svgEl.getAttribute("height") || "");
    if (Number.isFinite(attrW) && attrW > 0) width = attrW;
    if (Number.isFinite(attrH) && attrH > 0) height = attrH;
  }

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));

  const serialised = new XMLSerializer().serializeToString(clone);
  const utf8 = new TextEncoder().encode(serialised);
  let binary = "";
  for (let i = 0; i < utf8.length; i++) binary += String.fromCharCode(utf8[i]);
  const svgDataUrl = `data:image/svg+xml;base64,${btoa(binary)}`;

  const maxSide = Math.max(width, height, 1);
  const scale = Math.min(2, MAX_CANVAS_DIM / maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  return await new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), SVG_LOAD_TIMEOUT_MS);

    const img = new Image();
    img.onload = () => {
      try {
        ctx.fillStyle = theme === "light" ? "#F4F3EF" : "#101624";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/png"));
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = svgDataUrl;
  });
}

/**
 * Render Mermaid blocks in client browser into high-DPI PNG data URLs matching
 * the active viewer theme so PDF export mirrors the rendered diagrams.
 */
export async function renderMermaidBlocksForPdf(
  content: string,
  isMermaidFile: boolean,
  theme: "light" | "dark",
): Promise<Record<string, string>> {
  const blocks = extractMermaidBlocks(content, isMermaidFile);
  if (blocks.length === 0) return {};

  const out: Record<string, string> = {};
  try {
    const mod = await import("mermaid");
    const mermaid = mod.default;
    mermaid.initialize({
      startOnLoad: false,
      theme: theme === "light" ? "default" : "dark",
      securityLevel: "strict",
    });

    for (let i = 0; i < blocks.length; i++) {
      const renderId = `pdf-mmd-${Date.now()}-${i}`;
      try {
        const { svg } = await mermaid.render(renderId, blocks[i]);
        const png = await svgToPngDataUrl(svg, theme);
        if (png) out[String(i)] = png;
      } catch {
        // Ignore individual invalid/unsupported diagram; PDF falls back to code card cleanly.
      } finally {
        if (typeof document !== "undefined") {
          for (const id of [renderId, `d${renderId}`, `i${renderId}`, `dom-${renderId}`]) {
            document.getElementById(id)?.remove();
          }
        }
      }
    }
  } catch {
    // Graceful fallback if mermaid fails to load
  }
  return out;
}

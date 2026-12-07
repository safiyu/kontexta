"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  Maximize2,
  RotateCcw,
  Scan,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";

interface MermaidViewerProps {
  source: string;
  className?: string;
  filename?: string;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `mermaid-${Date.now()}-${idCounter}`;
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

/**
 * mermaid.render() appends temporary DOM nodes to `document.body` to compute
 * SVG dimensions. On parse/render errors mermaid renders its built-in
 * "Syntax error in text" diagram (the bomb / cherry-style icon + version
 * banner) into that temp node AND skips its own cleanup path: so the error
 * SVG ends up orphaned at the bottom of the page, often visible AFTER the
 * footer. Remove everything keyed off the render id we passed in.
 */
function cleanupMermaidLeftovers(id: string): void {
  if (typeof document === "undefined") return;
  const exactIds = [id, `d${id}`, `i${id}`, `dom-${id}`];
  for (const eid of exactIds) {
    const el = document.getElementById(eid);
    if (el) el.remove();
  }
  try {
    const prefixed = document.querySelectorAll(
      `[id="${id}"], [id^="d${id}"], [id^="i${id}"], [id^="dom-${id}"]`,
    );
    prefixed.forEach((el) => el.remove());
  } catch {
    // Best-effort selector cleanup.
  }
}

function sanitizeFilename(name?: string): string {
  if (!name) return "diagram";
  const base = name.split(/[\\/]/).pop()?.trim() ?? "";
  const stem = base.replace(/\.(mmd|md|markdown)$/i, "").trim();
  return stem || "diagram";
}

function parseSvg(raw: string): SVGSVGElement | null {
  const doc = new DOMParser().parseFromString(raw, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    const container = document.createElement("div");
    container.innerHTML = raw;
    return container.querySelector("svg") as SVGSVGElement | null;
  }
  return doc.documentElement.tagName.toLowerCase() === "svg"
    ? (doc.documentElement as unknown as SVGSVGElement)
    : null;
}

function measureSvgDimensions(
  svgEl: SVGSVGElement,
  liveEl?: SVGSVGElement | null,
): { width: number; height: number } {
  const viewBox = svgEl.viewBox?.baseVal;
  if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
    return { width: viewBox.width, height: viewBox.height };
  }
  if (liveEl) {
    try {
      const bbox = liveEl.getBBox();
      if (bbox.width > 0 && bbox.height > 0) {
        return { width: bbox.width, height: bbox.height };
      }
    } catch {
      // getBBox can throw on detached nodes; fall back below.
    }
    const rect = liveEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return { width: rect.width, height: rect.height };
    }
  }
  return { width: 800, height: 600 };
}

async function renderSvgToPngBlob(
  svg: string,
  liveEl: SVGSVGElement | null,
  resolvedTheme?: string,
): Promise<Blob> {
  const svgEl = liveEl ?? parseSvg(svg);
  if (!svgEl) {
    throw new Error("Could not parse rendered SVG");
  }

  const { width, height } = measureSvgDimensions(svgEl, liveEl);
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));

  const serialised = new XMLSerializer().serializeToString(clone);
  const utf8 = new TextEncoder().encode(serialised);
  let binary = "";
  for (let i = 0; i < utf8.length; i++) binary += String.fromCharCode(utf8[i]);
  const dataUrl = `data:image/svg+xml;base64,${btoa(binary)}`;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }

  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // Match Kontexta's Blueprint dark surface (#090D16) in dark mode or clean white in light mode.
      ctx.fillStyle = resolvedTheme === "light" ? "#ffffff" : "#090D16";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        canvas.toBlob((blob) => {
          if (!blob) {
            reject(new Error("Canvas returned an empty PNG"));
            return;
          }
          resolve(blob);
        }, "image/png");
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    img.onerror = () => {
      reject(
        new Error(
          "SVG could not be loaded as an image (it may reference external resources or unsupported features)",
        ),
      );
    };
    img.src = dataUrl;
  });
}

export function MermaidViewer({ source, className, filename }: MermaidViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fullscreenContainerRef = useRef<HTMLDivElement | null>(null);
  const inlineViewportRef = useRef<HTMLDivElement | null>(null);
  const fullscreenViewportRef = useRef<HTMLDivElement | null>(null);
  const dragOriginRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"diagram" | "source">("diagram");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [copiedAction, setCopiedAction] = useState<"source" | "png" | "error" | null>(null);

  const { resolvedTheme } = useTheme();
  const isStandalone = Boolean(filename);

  const markCopied = (kind: "source" | "png" | "error") => {
    setCopiedAction(kind);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setCopiedAction((cur) => (cur === kind ? null : cur));
    }, 1500);
  };

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [source, fullscreen]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  useEffect(() => {
    let cancelled = false;
    const renderId = nextId();
    setRendering(true);
    setError(null);
    setSvg(null);

    (async () => {
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          theme: resolvedTheme === "light" ? "default" : "dark",
          securityLevel: "strict",
        });
        const { svg: rendered } = await mermaid.render(renderId, source);
        if (!cancelled) {
          setSvg(rendered);
        }
        cleanupMermaidLeftovers(renderId);
      } catch (e) {
        cleanupMermaidLeftovers(renderId);
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e);
          setError(msg);
          setSvg(null);
        }
      } finally {
        if (!cancelled) {
          setRendering(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      cleanupMermaidLeftovers(renderId);
    };
  }, [source, resolvedTheme]);

  const stem = sanitizeFilename(filename);

  const handleZoomIn = useCallback(() => {
    setZoom((z) => clampZoom(z + ZOOM_STEP));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((z) => clampZoom(z - ZOOM_STEP));
  }, []);

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleFit = useCallback(() => {
    if (!svg) return;
    const viewport = fullscreen ? fullscreenViewportRef.current : inlineViewportRef.current;
    const activeContainer = fullscreen ? fullscreenContainerRef.current : containerRef.current;
    const liveEl = activeContainer?.querySelector("svg") as SVGSVGElement | null;
    const svgEl = liveEl ?? parseSvg(svg);
    if (!viewport || !svgEl) {
      handleResetView();
      return;
    }
    const { width, height } = measureSvgDimensions(svgEl, liveEl);
    const vpRect = viewport.getBoundingClientRect();
    const availW = Math.max(200, vpRect.width - 32);
    const availH = Math.max(200, vpRect.height - 32);
    const nextZoom = clampZoom(Math.min(availW / width, availH / height, 2));
    setZoom(nextZoom);
    setPan({ x: 0, y: 0 });
  }, [svg, fullscreen, handleResetView]);

  const handleCopySource = async () => {
    try {
      await navigator.clipboard?.writeText(source);
      markCopied("source");
      toast.success("Copied Mermaid source");
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const handleCopyErrorPrompt = async () => {
    const prompt = `Fix this Mermaid diagram error:\n\nError: ${error ?? "Unknown render error"}\n\n\`\`\`mermaid\n${source}\n\`\`\``;
    try {
      await navigator.clipboard?.writeText(prompt);
      markCopied("error");
      toast.success("Copied error & source for AI");
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const handleExportSvg = () => {
    if (!svg) return;
    const svgEl = parseSvg(svg);
    if (!svgEl) {
      toast.error("SVG export failed: could not parse rendered SVG");
      return;
    }
    // Serialise via XMLSerializer so HTML inside <foreignObject> (e.g. <br>) is emitted as valid XML (<br/>).
    svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svgEl.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    const serialised = new XMLSerializer().serializeToString(svgEl);
    const withDecl = serialised.startsWith("<?xml")
      ? serialised
      : `<?xml version="1.0" encoding="UTF-8"?>\n${serialised}`;
    const blob = new Blob([withDecl], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${stem}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportPng = async () => {
    if (!svg) return;
    const activeContainer = fullscreen ? fullscreenContainerRef.current : containerRef.current;
    const liveEl = activeContainer?.querySelector("svg") as SVGSVGElement | null;
    try {
      const blob = await renderSvgToPngBlob(svg, liveEl, resolvedTheme);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${stem}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(`PNG export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleCopyPng = async () => {
    if (!svg) return;
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      toast.error("PNG clipboard copy is not supported in this browser — use PNG download instead");
      return;
    }
    const activeContainer = fullscreen ? fullscreenContainerRef.current : containerRef.current;
    const liveEl = activeContainer?.querySelector("svg") as SVGSVGElement | null;
    try {
      const blob = await renderSvgToPngBlob(svg, liveEl, resolvedTheme);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      markCopied("png");
      toast.success("Copied diagram PNG");
    } catch (e) {
      toast.error(`Could not copy PNG: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || viewMode !== "diagram" || !svg) return;
    dragOriginRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer ids.
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    setPan({
      x: origin.panX + (e.clientX - origin.clientX),
      y: origin.panY + (e.clientY - origin.clientY),
    });
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    dragOriginRef.current = null;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
    } catch {
      // Ignore release errors.
    }
  };

  useEffect(() => {
    if (viewMode !== "diagram" || !svg) return;
    const vp = fullscreen ? fullscreenViewportRef.current : inlineViewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (!fullscreen && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      setZoom((z) => clampZoom(z + delta));
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [fullscreen, viewMode, svg]);

  const renderToolbar = (inFullscreen: boolean) => (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border)] bg-[var(--bg-secondary)]/70">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label="Diagram view"
          className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-0.5 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "diagram"}
            onClick={() => setViewMode("diagram")}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
              viewMode === "diagram"
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Eye className="w-3 h-3" aria-hidden />
            Diagram
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "source"}
            onClick={() => setViewMode("source")}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors ${
              viewMode === "source"
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Code2 className="w-3 h-3" aria-hidden />
            Source
          </button>
        </div>

        {viewMode === "diagram" && svg && (
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-0.5 text-xs">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Zoom out"
              title="Zoom out"
              className="p-1 rounded hover:bg-[var(--bg-secondary)] disabled:opacity-40"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              aria-label="Reset zoom"
              title="Reset zoom and pan (100%)"
              className="px-2 py-0.5 rounded font-mono text-[11px] hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in"
              title="Zoom in"
              className="p-1 rounded hover:bg-[var(--bg-secondary)] disabled:opacity-40"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={handleFit}
              aria-label="Fit diagram to view"
              title="Fit diagram to viewport"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Scan className="w-3 h-3" aria-hidden />
              Fit
            </button>
            {(zoom !== 1 || pan.x !== 0 || pan.y !== 0) && (
              <button
                type="button"
                onClick={handleResetView}
                aria-label="Reset pan and zoom"
                title="Reset view"
                className="p-1 rounded hover:bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
              >
                <RotateCcw className="w-3 h-3" aria-hidden />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => void handleCopySource()}
          aria-label="Copy Mermaid source"
          title="Copy Mermaid source"
          className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
        >
          {copiedAction === "source" ? (
            <Check className="w-3 h-3 text-emerald-500" aria-hidden />
          ) : (
            <Copy className="w-3 h-3" aria-hidden />
          )}
          Source
        </button>

        {svg && (
          <>
            <button
              type="button"
              onClick={() => void handleCopyPng()}
              aria-label="Copy diagram as PNG"
              title="Copy diagram image (PNG) to clipboard"
              className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
            >
              {copiedAction === "png" ? (
                <Check className="w-3 h-3 text-emerald-500" aria-hidden />
              ) : (
                <ImageIcon className="w-3 h-3" aria-hidden />
              )}
              Copy PNG
            </button>
            <button
              type="button"
              onClick={handleExportSvg}
              aria-label="Export diagram as SVG"
              title="Download SVG"
              className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
            >
              <Download className="w-3 h-3" aria-hidden />
              SVG
            </button>
            <button
              type="button"
              onClick={() => void handleExportPng()}
              aria-label="Export diagram as PNG"
              title="Download PNG (2x)"
              className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
            >
              <Download className="w-3 h-3" aria-hidden />
              PNG
            </button>
          </>
        )}

        {inFullscreen ? (
          <button
            type="button"
            onClick={() => setFullscreen(false)}
            aria-label="Close fullscreen"
            title="Close fullscreen (Esc)"
            className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" aria-hidden />
            Close
          </button>
        ) : (
          svg && (
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              aria-label="Open diagram fullscreen"
              title="Fullscreen viewer"
              className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
            >
              <Maximize2 className="w-3 h-3" aria-hidden />
              Fullscreen
            </button>
          )
        )}
      </div>
    </div>
  );

  const renderCanvas = (inFullscreen: boolean) => {
    const vpRef = inFullscreen ? fullscreenViewportRef : inlineViewportRef;
    const svgRef = inFullscreen ? fullscreenContainerRef : containerRef;

    if (viewMode === "source") {
      return (
        <pre
          className={`p-4 font-mono text-xs overflow-auto bg-[var(--bg-primary)] text-[var(--text-primary)] whitespace-pre-wrap ${
            inFullscreen ? "flex-1 min-h-0" : "max-h-[70vh]"
          }`}
        >
          {source}
        </pre>
      );
    }

    return (
      <div
        ref={vpRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={{
          backgroundImage:
            "radial-gradient(circle, var(--border) 1px, transparent 1px)",
          backgroundSize: "18px 18px",
        }}
        className={`relative overflow-hidden select-none flex items-center justify-center p-4 ${
          inFullscreen
            ? "flex-1 min-h-0"
            : isStandalone
              ? "min-h-[380px] max-h-[75vh]"
              : "min-h-[200px] max-h-[65vh]"
        } ${dragging ? "cursor-grabbing" : svg ? "cursor-grab" : ""}`}
      >
        {rendering ? (
          <div className="flex flex-col items-center gap-2 py-12 text-xs text-[var(--text-secondary)]">
            <div className="skeleton h-28 w-56 rounded-lg" />
            <span>Rendering diagram…</span>
          </div>
        ) : svg && (!fullscreen || inFullscreen) ? (
          <div
            ref={svgRef}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: "center center",
              transition: dragging ? "none" : "transform 120ms ease-out",
            }}
            className="max-w-none"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : null}
      </div>
    );
  };

  if (error) {
    return (
      <div className={className}>
        <div
          role="alert"
          className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[var(--danger)]">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
              <span>Could not render Mermaid diagram</span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyErrorPrompt()}
              className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1 bg-[var(--bg-primary)]"
            >
              {copiedAction === "error" ? (
                <Check className="w-3 h-3 text-emerald-500" aria-hidden />
              ) : (
                <Copy className="w-3 h-3" aria-hidden />
              )}
              Copy Error + Source for AI
            </button>
          </div>
          <pre className="text-xs text-[var(--danger)] whitespace-pre-wrap font-mono">
            {error}
          </pre>
          <pre className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-xs overflow-x-auto font-mono">
            {source}
          </pre>
        </div>
      </div>
    );
  }

  return (
    <div className={className}>
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/35 overflow-hidden flex flex-col">
        {renderToolbar(false)}
        {renderCanvas(false)}
        {viewMode === "diagram" && svg && (
          <div className="px-3 py-1.5 border-t border-[var(--border)]/60 bg-[var(--bg-secondary)]/40 text-[11px] text-[var(--text-tertiary)] flex items-center justify-between gap-2">
            <span>Drag to pan · Ctrl/Cmd + scroll to zoom</span>
            {filename && <span className="font-mono truncate">{filename}</span>}
          </div>
        )}
      </div>

      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={filename ? `${filename} diagram` : "Mermaid diagram fullscreen"}
          className="fixed inset-0 z-[var(--z-modal)] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFullscreen(false);
          }}
        >
          <div className="w-full h-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-primary)] shadow-2xl overflow-hidden flex flex-col">
            {renderToolbar(true)}
            {renderCanvas(true)}
            <div className="px-4 py-2 border-t border-[var(--border)] bg-[var(--bg-secondary)]/50 text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
              <span>Drag to pan · Scroll to zoom · Esc to close</span>
              {filename && <span className="font-mono truncate">{filename}</span>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

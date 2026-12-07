"use client";
import { useEffect, useMemo, useRef } from "react";
import { useTheme } from "next-themes";

const DARK_FILTER = "invert(1) hue-rotate(180deg)";
const BASE_CSS = "html{background:#fff}body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;margin:16px;color:#111}img{max-width:100%}";
const DARK_CSS = `html.kx-dark{filter:${DARK_FILTER}}html.kx-dark img,html.kx-dark svg,html.kx-dark video,html.kx-dark canvas{filter:${DARK_FILTER}}html.kx-dark svg svg{filter:none}`;
const FULL_CSS = "html.kx-full body>*{max-width:none!important}";

export function buildReportSrcDoc(html: string, dark: boolean, full = false): string {
  const rootClass = [dark && "kx-dark", full && "kx-full"].filter(Boolean).join(" ");
  return `<!doctype html><html${rootClass ? ` class="${rootClass}"` : ""}><head><meta charset="utf-8"><base href="/api/reports/"><style>${BASE_CSS}${DARK_CSS}${FULL_CSS}</style></head><body>${html}</body></html>`;
}

function syncRootClasses(frame: HTMLIFrameElement | null, dark: boolean, full: boolean) {
  const root = frame?.contentDocument?.documentElement;
  root?.classList.toggle("kx-dark", dark);
  root?.classList.toggle("kx-full", full);
}

export function HtmlViewer({ html, dark: darkOverride, full = false }: { html: string; dark?: boolean; full?: boolean }) {
  const appDark = useTheme().resolvedTheme !== "light";
  const dark = darkOverride ?? appDark;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const modeRef = useRef({ dark, full });
  modeRef.current = { dark, full };
  // srcDoc depends on html only, so a mode switch toggles root classes in place and never reloads the frame
  const srcDoc = useMemo(() => buildReportSrcDoc(html, modeRef.current.dark, modeRef.current.full), [html]);
  useEffect(() => {
    syncRootClasses(frameRef.current, dark, full);
  }, [dark, full]);
  return (
    <iframe
      ref={frameRef}
      title="report"
      // allow-same-origin (no allow-scripts, so it can't be combined to escape) keeps the SameSite=Lax cookie flowing to /api/reports/resources/*
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      onLoad={() => syncRootClasses(frameRef.current, modeRef.current.dark, modeRef.current.full)}
      style={{ width: "100%", height: "100%", border: "0", background: dark ? "var(--bg-primary)" : "white" }}
    />
  );
}

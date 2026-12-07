"use client";
import { useEffect, useMemo, useRef } from "react";
import { useTheme } from "next-themes";

const DARK_FILTER = "invert(1) hue-rotate(180deg)";
const BASE_CSS = "html{background:#fff}body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;margin:16px;color:#111}img{max-width:100%}";
const DARK_CSS = `html.kx-dark{filter:${DARK_FILTER}}html.kx-dark img,html.kx-dark svg,html.kx-dark video,html.kx-dark canvas{filter:${DARK_FILTER}}html.kx-dark svg svg{filter:none}`;

export function buildReportSrcDoc(html: string, dark: boolean): string {
  return `<!doctype html><html${dark ? ' class="kx-dark"' : ""}><head><meta charset="utf-8"><base href="/api/reports/"><style>${BASE_CSS}${DARK_CSS}</style></head><body>${html}</body></html>`;
}

function syncDarkClass(frame: HTMLIFrameElement | null, dark: boolean) {
  frame?.contentDocument?.documentElement.classList.toggle("kx-dark", dark);
}

export function HtmlViewer({ html, dark: darkOverride }: { html: string; dark?: boolean }) {
  const appDark = useTheme().resolvedTheme !== "light";
  const dark = darkOverride ?? appDark;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const darkRef = useRef(dark);
  darkRef.current = dark;
  // srcDoc depends on html only, so a theme switch toggles the class in place and never reloads the frame
  const srcDoc = useMemo(() => buildReportSrcDoc(html, darkRef.current), [html]);
  useEffect(() => {
    syncDarkClass(frameRef.current, dark);
  }, [dark]);
  return (
    <iframe
      ref={frameRef}
      title="report"
      // allow-same-origin (no allow-scripts, so it can't be combined to escape) keeps the SameSite=Lax cookie flowing to /api/reports/resources/*
      sandbox="allow-same-origin"
      srcDoc={srcDoc}
      onLoad={() => syncDarkClass(frameRef.current, darkRef.current)}
      style={{ width: "100%", height: "100%", border: "0", background: dark ? "var(--bg-primary)" : "white" }}
    />
  );
}

"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMediaQuery } from "@/hooks/use-media-query";

const STORAGE_KEY = "kontexta:pane-widths:v1";
const DEFAULT_LEFT = 240;
const DEFAULT_MIDDLE = 320;
const MIN_LEFT = 180;
const MAX_LEFT = 360;
const MIN_MIDDLE = 260;
const MAX_MIDDLE = 600;

interface ThreePaneProps {
  left: ReactNode;
  leftRail?: ReactNode;
  middle: ReactNode;
  right: ReactNode;
  isPhone?: boolean;
  mobileTab?: "browse" | "files" | "read";
  leftCollapsed?: boolean;
  middleCollapsed?: boolean;
}

export function ThreePane({
  left,
  leftRail,
  middle,
  right,
  isPhone = false,
  mobileTab = "files",
  leftCollapsed = false,
  middleCollapsed = false,
}: ThreePaneProps) {
  const [leftWidth, setLeftWidth] = useState(DEFAULT_LEFT);
  const [middleWidth, setMiddleWidth] = useState(DEFAULT_MIDDLE);
  const [hydrated, setHydrated] = useState(false);

  const isTablet = useMediaQuery("(max-width: 1023px)");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.left === "number") setLeftWidth(clamp(parsed.left, MIN_LEFT, MAX_LEFT));
        if (typeof parsed.middle === "number") setMiddleWidth(clamp(parsed.middle, MIN_MIDDLE, MAX_MIDDLE));
      }
    } catch {}
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ left: leftWidth, middle: middleWidth }));
    } catch {}
  }, [hydrated, leftWidth, middleWidth]);

  const draggingRef = useRef<"left" | "middle" | null>(null);
  const startXRef = useRef(0);
  const startWidthRef = useRef(0);

  const onPointerDown = (which: "left" | "middle") => (e: React.PointerEvent) => {
    draggingRef.current = which;
    startXRef.current = e.clientX;
    startWidthRef.current = which === "left" ? leftWidth : middleWidth;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - startXRef.current;
    if (draggingRef.current === "left") {
      setLeftWidth(clamp(startWidthRef.current + dx, MIN_LEFT, MAX_LEFT));
    } else {
      setMiddleWidth(clamp(startWidthRef.current + dx, MIN_MIDDLE, MAX_MIDDLE));
    }
  };

  const onPointerUp = () => {
    draggingRef.current = null;
  };

  const showLeftRail = !isPhone && isTablet && !!leftRail && !leftCollapsed;

  return (
    <div className="flex flex-1 min-h-0 min-w-0" onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
      {showLeftRail ? (
        leftRail
      ) : (
        <>
          <div
            style={isPhone || leftCollapsed ? undefined : { width: leftWidth }}
            className={
              isPhone
                ? mobileTab === "browse"
                  ? "flex-1 w-full h-full overflow-y-auto bg-[var(--bg-primary)] scrollbar-thin"
                  : "hidden"
                : leftCollapsed
                  ? "hidden"
                  : "shrink-0 h-full overflow-y-auto bg-[var(--bg-secondary)]/35 border-r border-[var(--border)] scrollbar-thin"
            }
            onScroll={(e) => e.stopPropagation()}
          >
            {left}
          </div>
          {!isPhone && !leftCollapsed && (
            <div
              onPointerDown={onPointerDown("left")}
              className="w-1 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/40 transition-colors z-10"
            />
          )}
        </>
      )}
      <div
        style={isPhone || middleCollapsed ? undefined : { width: middleWidth }}
        className={
          isPhone
            ? mobileTab === "files"
              ? "flex-1 w-full h-full overflow-y-auto bg-[var(--bg-primary)]"
              : "hidden"
            : middleCollapsed
              ? "hidden"
              : "shrink-0 h-full overflow-y-auto bg-[var(--bg-primary)] border-r border-[var(--border)]"
        }
      >
        {middle}
      </div>
      {!isPhone && !middleCollapsed && (
        <div
          onPointerDown={onPointerDown("middle")}
          className="w-1 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/40 transition-colors z-10"
        />
      )}
      <div
        className={
          isPhone
            ? mobileTab === "read"
              ? "flex-1 min-w-0 bg-[var(--bg-primary)] overflow-y-auto flex flex-col"
              : "hidden"
            : "flex-1 min-w-0 bg-[var(--bg-primary)] overflow-y-auto flex flex-col"
        }
      >
        <div className="flex-1 min-w-0 overflow-auto relative">
          {right}
        </div>
      </div>
    </div>
  );
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

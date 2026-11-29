"use client";

import { useState, ReactNode } from "react";
import { ChevronRight } from "lucide-react";

interface TreeNodeProps {
  label: string;
  icon?: ReactNode;
  active?: boolean;
  initialExpanded?: boolean;
  children?: ReactNode;
  onClick?: () => void;
  hasHands?: boolean;
  count?: number;
  /** Renders at the right edge of the row (e.g. per-bucket "+" button). Clicks
      inside are not treated as row clicks. */
  trailingAction?: ReactNode;
}

export function TreeNode({
  label,
  icon,
  active = false,
  initialExpanded = false,
  children,
  onClick,
  hasHands = false,
  count,
  trailingAction,
}: TreeNodeProps) {
  const [expanded, setExpanded] = useState(initialExpanded);

  const hasChildren = !!children;

  const handleRowClick = () => {
    if (hasChildren && !expanded) {
      setExpanded(true);
    }
    onClick?.();
  };

  const handleToggleExpand = (e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded((prev) => !prev);
  };

  return (
    <div>
      <div
        onClick={handleRowClick}
        className={`relative flex items-center gap-1.5 py-1.5 px-2 rounded-lg text-sm cursor-pointer transition-all duration-150 group ${
          active
            ? "bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold"
            : "text-[var(--text-secondary)] hover:bg-[var(--accent-soft)]/70 hover:text-[var(--text-primary)]"
        }`}
      >
        {active && (
          <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-[var(--accent)] rounded-full bp-keep-round" />
        )}
        {hasChildren && (
          <button
            type="button"
            onClick={handleToggleExpand}
            aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`}
            aria-expanded={expanded}
            className="p-0.5 -ml-0.5 rounded hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
          >
            <ChevronRight
              className={`w-3 h-3 transition-transform duration-200 ${expanded ? "rotate-90" : ""}`}
              aria-hidden
            />
          </button>
        )}
        {icon && <span className="dark-icon shrink-0">{icon}</span>}
        <span className="truncate flex-1">{label}</span>
        {typeof count === "number" && count > 0 && (
          <span className="text-[10px] font-mono tabular-nums text-[var(--text-tertiary)] shrink-0">
            {count}
          </span>
        )}
        {hasHands && (
          <span
            className="ml-0.5 flex items-center justify-center text-[10px] text-[var(--accent)] opacity-80 shrink-0"
            title="Hands enabled"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3 h-3">
              <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
              <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
              <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
              <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
            </svg>
          </span>
        )}
        {trailingAction && (
          <span
            className="ml-auto flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            {trailingAction}
          </span>
        )}
      </div>

      <div
        className={`grid transition-all duration-200 ease-in-out ${
          hasChildren && expanded ? "grid-rows-[1fr] opacity-100 mt-0.5" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden ml-3">
          {children}
        </div>
      </div>
    </div>
  );
}

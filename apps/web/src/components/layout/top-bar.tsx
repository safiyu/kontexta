"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { Sun, Moon, AlertTriangle, Menu, Network, Calendar, RotateCw, Settings, Info, Upload, Eye, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { AnimatedLogo } from "./animated-logo";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import pkg from "../../../package.json";

// Shown in the dark theme's title-block annotation; sourced from
// package.json so it can't drift from the actual released version.
const KONTEXTA_REV = pkg.version;

interface TopBarProps {
  onSearch: () => void;
  onAbout: () => void;
  onConfigure: () => void;
  onPublish: () => void;
  onViewPublished: () => void;
  unresolvedConflicts?: number;
}

export function TopBar({
  onSearch,
  onAbout,
  onConfigure,
  onPublish,
  onViewPublished,
  unresolvedConflicts,
}: TopBarProps) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [unresolvedCount, setUnresolvedCount] = useState<number>(unresolvedConflicts ?? 0);

  useEffect(() => {
    if (unresolvedConflicts !== undefined) {
      setUnresolvedCount(unresolvedConflicts);
      return;
    }

    let cancelled = false;
    const fetchUnresolved = async () => {
      try {
        const res = await fetch("/api/conflicts?count=1", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled && typeof data?.count === "number") {
            setUnresolvedCount(data.count);
          }
        }
      } catch {
        // Ignore network / abort errors
      }
    };

    void fetchUnresolved();
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchUnresolved();
    }, 15_000);
    const handleChanged = () => { void fetchUnresolved(); };
    window.addEventListener("kontexta:conflicts-changed", handleChanged);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("kontexta:conflicts-changed", handleChanged);
    };
  }, [unresolvedConflicts]);

  const handleReindex = async () => {
    if (reindexing) return;
    setReindexing(true);
    try {
      const res = await fetch("/api/reindex", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.success) {
        const t = body.totals ?? { newly_indexed: 0, refreshed: 0, pruned: 0, errors: 0 };
        toast.success(
          `Reindexed ${body.scopes?.length ?? 0} scope(s) in ${body.duration_ms ?? "?"}ms - ` +
          `+${t.newly_indexed} new, ${t.refreshed} updated, ${t.pruned} removed` +
          (t.errors ? `, ${t.errors} scope error(s)` : ""),
        );
      } else if (res.status === 409) {
        toast.error("Reindex already in progress");
      } else {
        toast.error(`Reindex failed: ${body?.error ?? `HTTP ${res.status}`}`);
      }
    } catch (e: any) {
      toast.error(`Reindex failed: ${e?.message ?? "Network error"}`);
    } finally {
      setReindexing(false);
    }
  };

  useEffect(() => {
    setMounted(true);
    setIsMac(navigator.platform.toUpperCase().indexOf("MAC") >= 0);
  }, []);

  const modifier = isMac ? "⌘" : "Ctrl";

  return (
    <header className="sticky top-0 z-50 h-16 bg-[var(--bg-secondary)]/80 backdrop-blur-xl flex flex-nowrap items-center px-4 sm:px-6 border-b border-[var(--border)] gap-2 sm:gap-3 overflow-hidden transition-all">
      <div className="flex items-center gap-0 group cursor-pointer shrink-0" onClick={() => router.push("/")}>
        <AnimatedLogo size="sm" />
        <span
          className="-ml-3 font-extrabold text-xl tracking-[4px] font-title text-[var(--text-primary)] drop-shadow-[0_0_15px_rgba(180,120,30,0.1)] dark:drop-shadow-[0_0_15px_rgba(180,120,30,0.3)] transition-all group-hover:drop-shadow-[0_0_20px_rgba(180,120,30,0.5)] whitespace-nowrap"
        >
          ONTEXTA
        </span>
      </div>

      <div className="flex-1 min-w-[36px] sm:min-w-[140px] flex justify-center px-1 sm:px-4">
        <button
          onClick={onSearch}
          className="w-full max-w-[440px] h-10 px-2 sm:px-4 bg-[var(--bg-tertiary)]/50 text-[13px] text-[var(--text-secondary)] rounded-xl hover:bg-[var(--bg-secondary)] transition-all flex items-center justify-center sm:justify-start gap-2 sm:gap-3 border border-[var(--border)] group focus-glow whitespace-nowrap overflow-hidden shrink"
          aria-label="Search context"
          title={`Search context (${modifier}K)`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4 opacity-50 group-hover:opacity-100 transition-opacity shrink-0"
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <span className="hidden sm:inline flex-1 text-left opacity-60 group-hover:opacity-100 truncate">Search context...</span>
          <kbd className="hidden md:inline-block text-[10px] font-mono text-[var(--text-secondary)] bg-[var(--bg-secondary)] px-2 py-1 rounded-md border border-[var(--border)] shadow-sm opacity-50 shrink-0">{modifier}K</kbd>
        </button>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-nowrap">
        {unresolvedCount > 0 && (
          <Link
            href="/conflicts"
            onClick={(e) => {
              e.preventDefault();
              try {
                router.push("/conflicts");
              } catch {}
            }}
            className="btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-amber-accent bg-amber-accent/10 hover:bg-amber-accent/20 border border-amber-accent/30 bp-toolbar-btn whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-all"
            aria-label={`${unresolvedCount} unresolved conflict${unresolvedCount === 1 ? "" : "s"}`}
            title={`${unresolvedCount} unresolved conflict${unresolvedCount === 1 ? "" : "s"}`}
            data-testid="unresolved-conflicts-badge"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-accent shrink-0" aria-hidden />
            <span>Conflicts</span>
            <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-accent text-black font-extrabold leading-none">
              {unresolvedCount}
            </span>
          </Link>
        )}

        <button
          onClick={() => router.push("/graph")}
          className="hidden md:inline-flex btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0"
          aria-label="Open Knowledge Graph"
          title="Open Knowledge Graph"
        >
          Graph
        </button>

        <button
          onClick={() => router.push("/hygiene")}
          className="hidden md:inline-flex btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0"
          aria-label="Open Knowledge Hygiene"
          title="Open Knowledge Hygiene"
        >
          Hygiene
        </button>

        <button
          onClick={() => router.push("/calendar")}
          className="hidden md:inline-flex btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0"
          aria-label="Open Calendar"
          title="Open Calendar"
        >
          Calendar
        </button>

        <button
          onClick={handleReindex}
          disabled={reindexing}
          className={`hidden md:inline-flex btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0 ${reindexing ? "opacity-50" : ""}`}
          aria-label="Reindex - scan disk to add new files and remove orphan rows"
          title="Reindex Knowledge Base + all projects: add new files and drop orphan rows"
        >
          {reindexing ? "Reindexing…" : "Reindex"}
        </button>

        <button
          onClick={onConfigure}
          className="hidden md:inline-flex btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0"
          aria-label="Configure Kontexta"
        >
          Configure
        </button>

        <button
          onClick={onAbout}
          className="hidden md:inline-flex btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0"
          aria-label="About Kontexta"
        >
          About
        </button>

        <div className="hidden md:block">
          <DropdownMenu
            trigger={
              <button
                className="btn btn-sm sm:btn-md !font-mono font-bold uppercase tracking-wider text-[var(--accent)] bp-toolbar-btn whitespace-nowrap shrink-0"
                aria-label="Publish menu"
                title="Publish documentation"
              >
                Publish&nbsp;▾
              </button>
            }
            items={[
              {
                label: "New Publish",
                onSelect: onPublish,
                icon: (
                  <svg className="w-4 h-4 text-[var(--accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M4 4h16v16H4z" />
                    <path d="M12 8v8M8 12h8" />
                  </svg>
                ),
              },
              {
                label: "View Published",
                onSelect: onViewPublished,
                icon: (
                  <svg className="w-4 h-4 text-[var(--accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                ),
              },
            ]}
          />
        </div>

        <div className="md:hidden">
          <DropdownMenu
            trigger={
              <button
                type="button"
                className="p-2 rounded-md text-[var(--accent)] hover:bg-[var(--bg-tertiary)] transition-colors shrink-0"
                aria-label="Open navigation menu"
                title="Menu"
              >
                <Menu className="w-4 h-4" aria-hidden />
              </button>
            }
            items={[
              { label: "Graph", onSelect: () => router.push("/graph"), icon: <Network className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Hygiene", onSelect: () => router.push("/hygiene"), icon: <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Calendar", onSelect: () => router.push("/calendar"), icon: <Calendar className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: reindexing ? "Reindexing…" : "Reindex", onSelect: handleReindex, icon: <RotateCw className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Configure", onSelect: onConfigure, icon: <Settings className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "About", onSelect: onAbout, icon: <Info className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "New Publish", onSelect: onPublish, icon: <Upload className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "View Published", onSelect: onViewPublished, icon: <Eye className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
            ]}
          />
        </div>

        <button
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            // Use router.push so React unmounts the WS hook cleanly before
            // navigating: prevents a spurious 1008 WS reconnect error.
            router.push("/login");
          }}
          className="p-2 rounded-md text-[var(--text-secondary)] hover:text-[var(--danger)] hover:bg-[var(--bg-tertiary)] transition-colors shrink-0"
          aria-label="Lock Kontexta"
          title="Lock Kontexta"
        >
          <svg
            className="w-4 h-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </button>

        <span className="hidden md:inline bp-title-block bp-annotation whitespace-nowrap shrink-0">REV {KONTEXTA_REV}</span>

        {mounted && (
          <button
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            className="px-2 h-5 rounded-md border border-[var(--border)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            aria-label="Toggle theme (light / dark)"
            title={`Theme: ${theme} - click to toggle`}
          >
            {theme === "light" ? (
              <Sun className="w-3 h-3" aria-hidden />
            ) : (
              <Moon className="w-3 h-3" aria-hidden />
            )}
            {theme === "light" ? "light" : "dark"}
          </button>
        )}
      </div>
    </header>
  );
}

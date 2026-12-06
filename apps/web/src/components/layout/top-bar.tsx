"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import {
  Sun,
  Moon,
  AlertTriangle,
  Menu,
  Network,
  Calendar,
  RotateCw,
  Settings,
  Info,
  Upload,
  Eye,
  Sparkles,
  Brain,
  GitMerge,
  MoreHorizontal,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  ListChecks,
} from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { AnimatedLogo } from "./animated-logo";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import pkg from "../../../package.json";

const KONTEXTA_REV = pkg.version;

interface TopBarProps {
  onSearch: () => void;
  onAbout: () => void;
  onConfigure: () => void;
  onPublish: () => void;
  onViewPublished: () => void;
  onNewFile?: () => void;
  focusMode?: boolean;
  onToggleFocus?: () => void;
  unresolvedConflicts?: number;
}

export function TopBar({
  onSearch,
  onAbout,
  onConfigure,
  onPublish,
  onViewPublished,
  onNewFile,
  focusMode = false,
  onToggleFocus,
  unresolvedConflicts,
}: TopBarProps) {
  const router = useRouter();
  const { theme, resolvedTheme, setTheme } = useTheme();
  const isLight = (resolvedTheme ?? theme) === "light";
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
    }, 60_000);
    const handleChanged = () => { void fetchUnresolved(); };
    const handleBadges = (e: Event) => {
      const n = (e as CustomEvent<{ unresolved_conflicts?: number }>).detail?.unresolved_conflicts;
      if (!cancelled && typeof n === "number") setUnresolvedCount(n);
    };
    window.addEventListener("kontexta:conflicts-changed", handleChanged);
    window.addEventListener("kontexta:badges", handleBadges);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("kontexta:conflicts-changed", handleChanged);
      window.removeEventListener("kontexta:badges", handleBadges);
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
    <header className="sticky top-0 z-50 h-14 bg-[var(--bg-secondary)]/85 backdrop-blur-xl flex flex-nowrap items-center px-3 sm:px-5 border-b border-[var(--border)] gap-2 sm:gap-3 transition-all">
      <div className="flex items-center gap-1.5 shrink-0">
        {onToggleFocus && (
          <button
            type="button"
            onClick={onToggleFocus}
            className="hidden lg:inline-flex btn btn-icon-sm text-[var(--text-secondary)]"
            aria-label={focusMode ? "Show sidebars" : "Focus mode (hide sidebars)"}
            title={focusMode ? `Show sidebars (${modifier}\\)` : `Focus mode (${modifier}\\)`}
          >
            {focusMode ? <PanelLeftOpen className="w-4 h-4" aria-hidden /> : <PanelLeftClose className="w-4 h-4" aria-hidden />}
          </button>
        )}
        <div className="flex items-center gap-0 group cursor-pointer shrink-0" onClick={() => router.push("/")}>
          <AnimatedLogo size="sm" />
          <span
            className="-ml-3 font-extrabold text-lg tracking-[3.5px] font-title text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent)] whitespace-nowrap"
          >
            ONTEXTA
          </span>
        </div>
      </div>

      <div className="flex-1 min-w-[36px] sm:min-w-[160px] flex justify-center px-1 sm:px-4">
        <button
          onClick={onSearch}
          className="w-full max-w-[520px] h-9 px-3 sm:px-3.5 bg-[var(--bg-primary)]/80 text-[13px] text-[var(--text-secondary)] rounded-lg hover:bg-[var(--bg-primary)] hover:border-[var(--border-strong)] transition-all flex items-center justify-center sm:justify-start gap-2.5 border border-[var(--border)] group focus-glow whitespace-nowrap overflow-hidden shrink"
          aria-label="Search context"
          title={`Search context (${modifier}K)`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4 opacity-60 group-hover:opacity-100 group-hover:text-[var(--accent)] transition-all shrink-0"
          >
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <span className="hidden sm:inline flex-1 text-left text-[var(--text-tertiary)] group-hover:text-[var(--text-secondary)] truncate">
            Search files, tags, or &gt; commands...
          </span>
          <kbd className="hidden md:inline-block text-[10px] font-mono text-[var(--text-secondary)] bg-[var(--bg-secondary)] px-1.5 py-0.5 rounded border border-[var(--border)] shrink-0">
            {modifier}K
          </kbd>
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
            className="btn btn-sm font-semibold text-amber-accent bg-[var(--accent-soft)] hover:bg-amber-accent/25 border border-[var(--border-strong)] whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-all"
            aria-label={`${unresolvedCount} unresolved conflict${unresolvedCount === 1 ? "" : "s"}`}
            title={`${unresolvedCount} unresolved conflict${unresolvedCount === 1 ? "" : "s"}`}
            data-testid="unresolved-conflicts-badge"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-accent shrink-0" aria-hidden />
            <span>Conflicts</span>
            <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-accent text-black font-extrabold leading-none bp-keep-round">
              {unresolvedCount}
            </span>
          </Link>
        )}

        {onNewFile && (
          <button
            type="button"
            onClick={onNewFile}
            className="hidden sm:inline-flex btn btn-sm btn-primary whitespace-nowrap shrink-0"
            aria-label="New file"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden />
            New
          </button>
        )}

        <div className="hidden lg:block">
          <DropdownMenu
            trigger={
              <button
                type="button"
                className="btn btn-sm btn-outline whitespace-nowrap shrink-0"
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
                icon: <Upload className="w-4 h-4 text-[var(--accent)]" aria-hidden />,
              },
              {
                label: "View Published",
                onSelect: onViewPublished,
                icon: <Eye className="w-4 h-4 text-[var(--accent)]" aria-hidden />,
              },
            ]}
          />
        </div>

        <div className="hidden lg:block">
          <DropdownMenu
            trigger={
              <button
                type="button"
                className="btn btn-icon-sm btn-outline shrink-0"
                aria-label="Workspace tools"
                title={`Tools & info (v${KONTEXTA_REV})`}
              >
                <MoreHorizontal className="w-4 h-4" aria-hidden />
              </button>
            }
            items={[
              {
                label: reindexing ? "Reindexing…" : "Reindex Vault",
                onSelect: handleReindex,
                icon: <RotateCw className={`w-4 h-4 text-[var(--accent)] ${reindexing ? "animate-spin" : ""}`} aria-hidden />,
              },
              {
                label: "Configure",
                onSelect: onConfigure,
                icon: <Settings className="w-4 h-4 text-[var(--accent)]" aria-hidden />,
              },
              {
                label: `About Kontexta (v${KONTEXTA_REV})`,
                onSelect: onAbout,
                icon: <Info className="w-4 h-4 text-[var(--accent)]" aria-hidden />,
              },
            ]}
          />
        </div>

        <div className="lg:hidden">
          <DropdownMenu
            trigger={
              <button
                type="button"
                className="btn btn-icon-sm btn-outline shrink-0"
                aria-label="Open navigation menu"
                title="Menu"
              >
                <Menu className="w-4 h-4" aria-hidden />
              </button>
            }
            items={[
              ...(onNewFile ? [{ label: "New File", onSelect: onNewFile, icon: <Plus className="w-4 h-4 text-[var(--accent)]" aria-hidden /> }] : []),
              { label: "Actions", onSelect: () => router.push("/actions"), icon: <ListChecks className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Graph", onSelect: () => router.push("/graph"), icon: <Network className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Hygiene", onSelect: () => router.push("/hygiene"), icon: <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Calendar", onSelect: () => router.push("/calendar"), icon: <Calendar className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Conflicts", onSelect: () => router.push("/conflicts"), icon: <GitMerge className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Brain & Sync", onSelect: () => router.push("/brain"), icon: <Brain className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: reindexing ? "Reindexing…" : "Reindex", onSelect: handleReindex, icon: <RotateCw className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "Configure", onSelect: onConfigure, icon: <Settings className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "About", onSelect: onAbout, icon: <Info className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "New Publish", onSelect: onPublish, icon: <Upload className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
              { label: "View Published", onSelect: onViewPublished, icon: <Eye className="w-4 h-4 text-[var(--accent)]" aria-hidden /> },
            ]}
          />
        </div>

        {mounted && (
          <button
            type="button"
            onClick={() => setTheme(isLight ? "dark" : "light")}
            className="btn btn-icon-sm btn-outline shrink-0"
            data-testid="top-bar-theme-toggle"
            aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
            title={isLight ? "Theme: light - click for dark mode" : "Theme: dark - click for light mode"}
          >
            {isLight ? (
              <Sun className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            ) : (
              <Moon className="w-4 h-4 text-[var(--text-secondary)]" aria-hidden />
            )}
          </button>
        )}

        <button
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            router.push("/login");
          }}
          className="lg:hidden btn btn-icon-sm text-[var(--text-secondary)] hover:text-[var(--danger)] shrink-0"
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
      </div>
    </header>
  );
}

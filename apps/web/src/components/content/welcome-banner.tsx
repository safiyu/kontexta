"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  CalendarDays,
  Clock,
  Database,
  FilePlus2,
  GitMerge,
  ListChecks,
  Network,
  Search,
  Sparkles,
  UserCircle,
} from "lucide-react";
import { ContentClassIcon } from "@/components/file-list/content-class-icon";
import type { ContentClass } from "kxta-core";

interface UpcomingEvent {
  id: number;
  title: string;
  starts_at: string;
  ends_at: string;
  entity_id: number;
  entity_name: string;
}

interface Conflict {
  kind: string;
  reason: string;
  event_a: { id: number; title: string; starts_at: string; entity_name: string };
  event_b: { id: number; title: string; starts_at: string; entity_name: string };
}

interface WelcomeVaultStats {
  total_files: number;
  kb_files: number;
  project_files: number;
  project_count: number;
  tag_count: number;
  total_content_bytes: number;
  est_tokens: number;
  db_size_bytes: number;
  open_actions: number;
  open_questions: number;
  open_total: number;
}

interface WelcomeResponse {
  today: string;
  profile: { exists: boolean; name: string | null; emptySections: string[]; daysSinceUpdate: number | null };
  upcoming: UpcomingEvent[];
  conflicts: Conflict[];
  stats?: WelcomeVaultStats;
}

export interface WelcomeRecentFile {
  id: number;
  title: string;
  path: string;
  content_class?: string | null;
}

export interface WelcomeBannerProps {
  recentFiles?: WelcomeRecentFile[];
  onSelectFile?: (id: number) => void;
  onNewFile?: () => void;
  onOpenProfile?: () => void;
  onSearch?: () => void;
  unresolvedConflicts?: number;
}

function fmtLongDate(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

function fmtEventTime(iso: string): { weekday: string; dayNum: string; day: string; time: string } {
  const d = new Date(iso);
  const weekday = d.toLocaleDateString(undefined, { weekday: "short" });
  const dayNum = String(d.getDate());
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return { weekday, dayNum, day, time };
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Working late";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function shortPath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/");
  return parts.slice(-2).join("/");
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(tokens);
}

function contentClassLabel(cls?: string | null): string {
  switch (cls) {
    case "dictionary":
      return "Dictionary";
    case "journal":
      return "Journal";
    case "project":
      return "Project";
    case "note":
      return "Note";
    default:
      return "File";
  }
}

export function WelcomeBanner({
  recentFiles = [],
  onSelectFile,
  onNewFile,
  onOpenProfile,
  onSearch,
  unresolvedConflicts = 0,
}: WelcomeBannerProps) {
  const [data, setData] = useState<WelcomeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  let router: ReturnType<typeof useRouter> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    router = useRouter();
  } catch {}

  const navigate = (href: string) => {
    try {
      if (router) router.push(href);
      else if (typeof window !== "undefined") window.location.href = href;
    } catch {}
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/welcome");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as WelcomeResponse;
        if (!cancelled) setData(body);
      } catch (e: any) {
        if (!cancelled) setError(e?.message ?? "Failed to load welcome");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <div className="h-full overflow-auto animate-fade-in bg-[var(--bg-primary)]">
        <div className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 py-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
            <div className="space-y-2">
              <div className="skeleton h-7 w-56" />
              <div className="skeleton h-4 w-40" />
            </div>
            <div className="flex gap-2">
              <div className="skeleton h-8 w-28" />
              <div className="skeleton h-8 w-24" />
              <div className="skeleton h-8 w-24" />
            </div>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
            <div className="skeleton h-48 rounded-xl" />
            <div className="skeleton h-48 rounded-xl" />
            <div className="skeleton h-48 rounded-xl" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="skeleton h-24 rounded-xl" />
            <div className="skeleton h-24 rounded-xl" />
            <div className="skeleton h-24 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="h-full flex items-center justify-center text-[var(--text-secondary)] p-6">
        <div className="text-center max-w-md">
          <p className="text-sm">Couldn&apos;t load your briefing{error ? `: ${error}` : ""}.</p>
        </div>
      </div>
    );
  }

  const hasConflicts = data.conflicts.length > 0;
  const hasEvents = data.upcoming.length > 0;
  const profileStale =
    data.profile.exists &&
    (data.profile.emptySections.length > 0 || (data.profile.daysSinceUpdate != null && data.profile.daysSinceUpdate >= 30));

  const conflictEventIds = new Set<number>();
  for (const c of data.conflicts) {
    conflictEventIds.add(c.event_a.id);
    conflictEventIds.add(c.event_b.id);
  }

  const shownRecent = recentFiles.slice(0, 6);
  const stats = data.stats;
  const kbPct = stats && stats.total_files > 0 ? Math.round((stats.kb_files / stats.total_files) * 100) : 0;
  const projPct = stats && stats.total_files > 0 ? Math.max(0, 100 - kbPct) : 0;

  return (
    <div className="h-full overflow-auto animate-fade-in bg-[var(--bg-primary)]">
      <div
        data-testid="welcome-mission-control"
        className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 py-6 space-y-6"
      >
        {/* Compact Top Bar */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="shrink-0 w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--bg-secondary)] border border-[var(--border)] flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-[var(--accent)]" aria-hidden />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)] truncate">
                {greeting()}{data.profile.name ? <>, <span className="text-[var(--accent)]">{data.profile.name}</span></> : ""}.
              </h1>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">{fmtLongDate(data.today)}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSearch && (
              <button
                type="button"
                onClick={onSearch}
                className="btn btn-sm btn-outline inline-flex items-center gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Search className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
                <span>Search vault</span>
                <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[11px] font-mono text-[var(--text-tertiary)] leading-none">
                  ⌘K
                </kbd>
              </button>
            )}
            {onNewFile && (
              <button
                type="button"
                onClick={onNewFile}
                className="btn btn-sm btn-primary inline-flex items-center gap-1.5"
              >
                <FilePlus2 className="w-3.5 h-3.5" aria-hidden />
                New File
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate("/graph")}
              className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
            >
              <Network className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              Open Graph
            </button>
            <button
              type="button"
              onClick={() => navigate("/calendar")}
              className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
            >
              <CalendarDays className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              Open Calendar
            </button>
          </div>
        </header>

        {/* Row 1: 3-Column Modular Telemetry Bento */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4 items-stretch">
          {/* Card A: Vault Snapshot */}
          {stats && (
            <section
              aria-label="Context statistics"
              data-testid="welcome-context-stats"
              className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 flex flex-col justify-between gap-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                    <Database className="w-4 h-4" aria-hidden />
                  </div>
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">Vault Snapshot</h2>
                </div>
                <span className="text-xs text-[var(--text-tertiary)]">
                  {stats.project_count} repo{stats.project_count === 1 ? "" : "s"}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-lg bg-[var(--bg-primary)]/70 border border-[var(--border)] p-3 text-center">
                <div className="min-w-0">
                  <div className="text-base sm:text-lg font-bold text-[var(--text-primary)] tabular-nums">
                    {stats.total_files.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[var(--text-tertiary)]">Files</div>
                </div>
                <div className="min-w-0 border-x border-[var(--border)] px-1">
                  <div className="text-base sm:text-lg font-bold text-[var(--text-primary)] tabular-nums truncate">
                    {fmtTokens(stats.est_tokens)} tokens
                  </div>
                  <div className="text-[11px] text-[var(--text-tertiary)]">Context</div>
                </div>
                <div className="min-w-0">
                  <div className="text-base sm:text-lg font-bold text-[var(--text-primary)] tabular-nums">
                    {fmtBytes(stats.db_size_bytes)}
                  </div>
                  <div className="text-[11px] text-[var(--text-tertiary)]">Vault DB</div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span>{stats.kb_files} KB</span>
                  <span className="truncate">
                    {stats.project_files} project · {stats.tag_count} tag{stats.tag_count === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--bg-tertiary)] overflow-hidden flex" aria-hidden>
                  <div
                    data-testid="vault-bar-kb"
                    className="h-full bg-[var(--accent)] transition-all"
                    style={{ width: `${kbPct}%` }}
                  />
                  <div
                    data-testid="vault-bar-project"
                    className="h-full bg-[var(--text-tertiary)]/50 transition-all"
                    style={{ width: `${projPct}%` }}
                  />
                </div>
                <div className="text-[11px] text-[var(--text-tertiary)]">
                  {fmtBytes(stats.total_content_bytes)} raw text · SQLite + FTS5
                </div>
              </div>
            </section>
          )}

          {/* Card B: Needs Attention & Workspace Tools */}
          <section
            aria-label="Needs attention"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <ListChecks className="w-4 h-4" aria-hidden />
                </div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Needs Attention</h2>
              </div>
              <span className="text-xs text-[var(--text-tertiary)]">One-click triage</span>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => navigate("/actions")}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-primary)]/70 border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors text-left group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ListChecks
                    className={`w-4 h-4 shrink-0 ${stats && stats.open_total > 0 ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]"}`}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      Actions &amp; Questions
                    </div>
                    {stats && (
                      <div className="text-[11px] text-[var(--text-tertiary)] truncate">
                        {stats.open_actions} task{stats.open_actions === 1 ? "" : "s"} · {stats.open_questions} question{stats.open_questions === 1 ? "" : "s"}
                      </div>
                    )}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-xs font-semibold tabular-nums shrink-0 ${
                    stats && stats.open_total > 0
                      ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {stats ? `${stats.open_total} open` : "Review"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigate("/conflicts")}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-primary)]/70 border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors text-left"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <GitMerge
                    className={`w-4 h-4 shrink-0 ${unresolvedConflicts > 0 ? "text-[var(--danger)]" : "text-[var(--text-tertiary)]"}`}
                    aria-hidden
                  />
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">Sync Conflicts</span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-xs font-semibold tabular-nums shrink-0 ${
                    unresolvedConflicts > 0
                      ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                      : "text-[var(--success)]"
                  }`}
                >
                  {unresolvedConflicts > 0 ? `${unresolvedConflicts} unresolved` : "All clear"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigate("/hygiene")}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-primary)]/70 border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors text-left group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden />
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">Knowledge Hygiene</span>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] shrink-0">
                  Duplicates &amp; links
                  <ArrowRight className="w-3 h-3" aria-hidden />
                </span>
              </button>

              <button
                type="button"
                onClick={() => navigate("/brain")}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-primary)]/70 border border-[var(--border)] hover:border-[var(--border-strong)] transition-colors text-left group"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Brain className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden />
                  <span className="text-xs font-semibold text-[var(--text-primary)] truncate">Brain &amp; Sync</span>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] shrink-0">
                  Relay &amp; devices
                  <ArrowRight className="w-3 h-3" aria-hidden />
                </span>
              </button>
            </div>
          </section>

          {/* Card C: Next 7 Days Schedule */}
          <section
            aria-label="Upcoming events"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                  <CalendarDays className="w-4 h-4" aria-hidden />
                </div>
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">Next 7 Days</h2>
              </div>
              {hasConflicts ? (
                <button
                  type="button"
                  onClick={() => navigate("/calendar")}
                  className="px-2 py-0.5 rounded bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-semibold shrink-0 hover:opacity-90"
                >
                  {data.conflicts.length} conflict{data.conflicts.length === 1 ? "" : "s"}
                </button>
              ) : hasEvents ? (
                <button
                  type="button"
                  onClick={() => navigate("/calendar")}
                  className="text-xs text-[var(--accent)] hover:underline shrink-0"
                >
                  View Calendar
                </button>
              ) : null}
            </div>

            {hasEvents ? (
              <ul className="space-y-1.5 flex-1">
                {data.upcoming.slice(0, 5).map((e) => {
                  const s = fmtEventTime(e.starts_at);
                  const en = fmtEventTime(e.ends_at);
                  const isConflict = conflictEventIds.has(e.id);
                  return (
                    <li key={e.id}>
                      <button
                        type="button"
                        onClick={() => navigate("/calendar")}
                        className="w-full text-left flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-primary)]/70 transition-colors min-w-0"
                      >
                        <div className="shrink-0 w-10 rounded-md bg-[var(--bg-primary)] border border-[var(--border)] py-1 text-center">
                          <div className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)] font-bold leading-none">
                            {s.weekday}
                          </div>
                          <div className="text-sm font-bold text-[var(--text-primary)] leading-tight tabular-nums mt-0.5">
                            {s.dayNum}
                          </div>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                              {e.title}
                            </span>
                            {isConflict && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--danger-soft)] text-[var(--danger)] text-[11px] font-semibold shrink-0 leading-none">
                                Overlap
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] truncate">
                            <Clock className="w-3 h-3 shrink-0" aria-hidden />
                            <span className="tabular-nums">{s.time}–{en.time}</span>
                            <span className="text-[var(--border)]">·</span>
                            <span className="truncate">{e.entity_name}</span>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center py-4 text-center">
                <p className="text-xs text-[var(--text-secondary)]">
                  Your calendar is clear for the next 7 days.
                </p>
                <button
                  type="button"
                  onClick={() => navigate("/calendar")}
                  className="btn btn-sm btn-outline mt-3"
                >
                  + Add Event
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Conditional Calendar Conflicts Detail Banner */}
        {hasConflicts && (
          <section
            aria-label="Calendar conflicts"
            className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/5 overflow-hidden"
          >
            <header className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-[var(--danger)]/30 bg-[var(--danger)]/10">
              <div className="shrink-0 w-8 h-8 rounded-lg bg-[var(--danger)]/15 text-[var(--danger)] flex items-center justify-center">
                <AlertTriangle className="w-4 h-4" aria-hidden />
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Calendar conflicts <span className="ml-1 text-[var(--text-secondary)] font-normal normal-case tracking-normal">({data.conflicts.length})</span>
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Overlaps or buffer violations in the next 7 days.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/calendar")}
                className="btn btn-sm btn-outline shrink-0"
              >
                Resolve in Calendar
              </button>
            </header>
            <ul className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--border)]">
              {data.conflicts.map((c, i) => {
                const a = fmtEventTime(c.event_a.starts_at);
                const b = fmtEventTime(c.event_b.starts_at);
                return (
                  <li key={i} className="px-4 py-3 text-sm bg-[var(--bg-primary)]/90">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[11px] uppercase tracking-widest text-[var(--danger)] font-bold">
                        {c.kind.replace(/_/g, " ")}
                      </span>
                      <span className="text-xs text-[var(--text-secondary)]">{c.reason}</span>
                    </div>
                    <div className="mt-1 text-xs text-[var(--text-primary)]">
                      <span className="font-medium">{c.event_a.title}</span>
                      <span className="text-[var(--text-secondary)]"> · {a.day} {a.time} · {c.event_a.entity_name}</span>
                    </div>
                    <div className="text-xs text-[var(--text-primary)]">
                      <span className="font-medium">{c.event_b.title}</span>
                      <span className="text-[var(--text-secondary)]"> · {b.day} {b.time} · {c.event_b.entity_name}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Row 2: Full-Width Continue Reading Shelf */}
        {shownRecent.length > 0 && (
          <section aria-label="Continue reading" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Continue Reading
              </h2>
              <span className="text-xs text-[var(--text-tertiary)]">
                {shownRecent.length} recent file{shownRecent.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {shownRecent.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onSelectFile?.(f.id)}
                  className="text-left rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:bg-[var(--accent-soft)] hover:border-[var(--border-strong)] p-3.5 flex flex-col justify-between gap-2.5 transition-all group min-w-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                      <ContentClassIcon
                        contentClass={(f.content_class as ContentClass | null) ?? null}
                        className="w-3.5 h-3.5 text-[var(--accent)] shrink-0"
                      />
                      <span>{contentClassLabel(f.content_class)}</span>
                    </span>
                    <ArrowRight
                      className="w-3.5 h-3.5 text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                      aria-hidden
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] truncate">
                      {f.title}
                    </div>
                    <div className="text-xs text-[var(--text-tertiary)] truncate font-mono mt-0.5">
                      {shortPath(f.path)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Row 3: Profile Freshness / Setup Strip */}
        {profileStale && (
          <section className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-soft)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="shrink-0 w-9 h-9 rounded-lg bg-[var(--bg-primary)] text-[var(--accent)] flex items-center justify-center border border-[var(--border)]">
                <UserCircle className="w-4 h-4" aria-hidden />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Keep your profile current
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {data.profile.emptySections.length > 0 && (
                    <>
                      The agent uses your profile to honor coding style and name people correctly.{" "}
                      <span className="text-[var(--text-primary)] font-medium">
                        {data.profile.emptySections.length} section{data.profile.emptySections.length === 1 ? "" : "s"} still empty
                      </span>
                      : {data.profile.emptySections.join(", ")}.
                    </>
                  )}
                  {data.profile.emptySections.length === 0 &&
                    data.profile.daysSinceUpdate != null &&
                    data.profile.daysSinceUpdate >= 30 && (
                      <>Your profile hasn&apos;t been updated in {data.profile.daysSinceUpdate} days.</>
                    )}
                </p>
              </div>
            </div>
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="btn btn-sm btn-primary inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center"
              >
                Edit Profile
                <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
          </section>
        )}

        {!data.profile.exists && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="shrink-0 w-9 h-9 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
                <UserCircle className="w-4 h-4" aria-hidden />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Set up your profile
                </h3>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Kontexta hands your profile to the agent on every session start: coding rules, roadmap, team roster. Create one to make sessions consistent.
                </p>
              </div>
            </div>
            {onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="btn btn-sm btn-primary inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center"
              >
                Set Up Profile
                <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

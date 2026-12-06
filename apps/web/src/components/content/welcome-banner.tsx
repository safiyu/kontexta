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
  FileText,
  GitMerge,
  HardDrive,
  ListChecks,
  Network,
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
  unresolvedConflicts?: number;
}

function fmtLongDate(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

function fmtEventTime(iso: string): { day: string; time: string } {
  const d = new Date(iso);
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return { day, time };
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

export function WelcomeBanner({
  recentFiles = [],
  onSelectFile,
  onNewFile,
  onOpenProfile,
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
      <div className="h-full flex items-center justify-center animate-fade-in">
        <div className="w-full max-w-2xl px-8 space-y-4">
          <div className="skeleton h-8 w-2/3" />
          <div className="skeleton h-4 w-1/2" />
          <div className="skeleton h-20 w-full" />
          <div className="skeleton h-20 w-full" />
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

  return (
    <div className="h-full overflow-auto animate-fade-in bg-[var(--bg-primary)]">
      <div className="max-w-3xl mx-auto px-6 py-9 space-y-7">
        {/* Hero + Quick Actions */}
        <header className="space-y-4">
          <div className="flex items-start gap-4">
            <div className="shrink-0 w-14 h-14 rounded-2xl bg-gradient-to-br from-[var(--accent-soft)] to-[var(--bg-secondary)] border border-[var(--border)] flex items-center justify-center">
              <Sparkles className="w-7 h-7 text-[var(--accent)]" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                {greeting()}{data.profile.name ? <>, <span className="text-[var(--accent)]">{data.profile.name}</span></> : ""}.
              </h1>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">{fmtLongDate(data.today)}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
            <button
              type="button"
              onClick={() => navigate("/actions")}
              className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
            >
              <ListChecks className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              Actions &amp; Questions
            </button>
            <button
              type="button"
              onClick={() => navigate("/hygiene")}
              className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              Knowledge Hygiene
            </button>
          </div>
        </header>

        {/* Context Statistics */}
        {data.stats && (
          <section aria-label="Context statistics" data-testid="welcome-context-stats" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Context Files</span>
                <FileText className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              </div>
              <div className="mt-1.5 text-lg font-bold text-[var(--text-primary)]">
                {data.stats.total_files.toLocaleString()}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                {data.stats.kb_files} KB · {data.stats.project_files} project · {data.stats.project_count} repo{data.stats.project_count === 1 ? "" : "s"}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Total Context</span>
                <Database className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              </div>
              <div className="mt-1.5 text-lg font-bold text-[var(--text-primary)]">
                {fmtTokens(data.stats.est_tokens)} tokens
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                {fmtBytes(data.stats.total_content_bytes)} raw text · {data.stats.tag_count} tag{data.stats.tag_count === 1 ? "" : "s"}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Size on Disk</span>
                <HardDrive className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden />
              </div>
              <div className="mt-1.5 text-lg font-bold text-[var(--text-primary)]">
                {fmtBytes(data.stats.db_size_bytes)}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                SQLite vault + WAL + FTS5
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate("/actions")}
              className={`text-left rounded-xl border p-3.5 transition-all hover:border-[var(--border-strong)] ${
                data.stats.open_total > 0
                  ? "border-[var(--border-strong)] bg-[var(--accent-soft)]"
                  : "border-[var(--border)] bg-[var(--bg-secondary)]/50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Open Actions</span>
                <ListChecks className={`w-3.5 h-3.5 ${data.stats.open_total > 0 ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]"}`} aria-hidden />
              </div>
              <div className="mt-1.5 text-lg font-bold text-[var(--text-primary)]">
                {data.stats.open_total} open
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
                {data.stats.open_actions} task{data.stats.open_actions === 1 ? "" : "s"} · {data.stats.open_questions} question{data.stats.open_questions === 1 ? "" : "s"}
              </div>
            </button>
          </section>
        )}

        {/* Vault Pulse */}
        <section aria-label="Vault pulse" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => navigate("/conflicts")}
            className={`text-left rounded-xl border p-3.5 transition-all hover:border-[var(--border-strong)] ${
              unresolvedConflicts > 0
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)]"
                : "border-[var(--border)] bg-[var(--bg-secondary)]/50"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">Sync Conflicts</span>
              <GitMerge className={`w-4 h-4 ${unresolvedConflicts > 0 ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]"}`} aria-hidden />
            </div>
            <div className="mt-1.5 text-sm font-bold text-[var(--text-primary)]">
              {unresolvedConflicts > 0 ? `${unresolvedConflicts} unresolved` : "All clear"}
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate("/hygiene")}
            className="text-left rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3.5 transition-all hover:border-[var(--border-strong)]"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">Vault Hygiene</span>
              <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            </div>
            <div className="mt-1.5 text-sm font-bold text-[var(--text-primary)]">Review duplicates &amp; refs</div>
          </button>

          <button
            type="button"
            onClick={() => navigate("/brain")}
            className="text-left rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3.5 transition-all hover:border-[var(--border-strong)]"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">Brain &amp; Sync</span>
              <Brain className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            </div>
            <div className="mt-1.5 text-sm font-bold text-[var(--text-primary)]">Manage relay &amp; devices</div>
          </button>
        </section>

        {/* Continue Reading */}
        {recentFiles.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Continue Reading
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {recentFiles.slice(0, 6).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onSelectFile?.(f.id)}
                  className="text-left rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 hover:bg-[var(--accent-soft)] hover:border-[var(--border-strong)] px-3.5 py-2.5 flex items-center gap-3 transition-all group"
                >
                  <ContentClassIcon
                    contentClass={(f.content_class as ContentClass | null) ?? null}
                    className="w-4 h-4 text-[var(--accent)] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] truncate">
                      {f.title}
                    </div>
                    <div className="text-[11px] text-[var(--text-tertiary)] truncate font-mono">
                      {shortPath(f.path)}
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" aria-hidden />
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Conflicts (only when present: front and center) */}
        {hasConflicts && (
          <section className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger)]/5 overflow-hidden">
            <header className="flex items-center gap-3 px-4 py-3 border-b border-[var(--danger)]/30 bg-[var(--danger)]/10">
              <div className="shrink-0 w-9 h-9 rounded-lg bg-[var(--danger)]/15 text-[var(--danger)] flex items-center justify-center">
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
            <ul className="divide-y divide-[var(--border)]">
              {data.conflicts.map((c, i) => {
                const a = fmtEventTime(c.event_a.starts_at);
                const b = fmtEventTime(c.event_b.starts_at);
                return (
                  <li key={i} className="px-4 py-3 text-sm">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[10px] uppercase tracking-widest text-[var(--danger)] font-bold">{c.kind.replace(/_/g, " ")}</span>
                      <span className="text-[11px] text-[var(--text-secondary)]">{c.reason}</span>
                    </div>
                    <div className="mt-1 text-[var(--text-primary)]">
                      <span className="font-medium">{c.event_a.title}</span>
                      <span className="text-[var(--text-secondary)]"> · {a.day} {a.time} · {c.event_a.entity_name}</span>
                    </div>
                    <div className="text-[var(--text-primary)]">
                      <span className="font-medium">{c.event_b.title}</span>
                      <span className="text-[var(--text-secondary)]"> · {b.day} {b.time} · {c.event_b.entity_name}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Upcoming events */}
        <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 overflow-hidden">
          <header className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border)]">
            <div className="shrink-0 w-9 h-9 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
              <CalendarDays className="w-4 h-4" aria-hidden />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">Upcoming (next 7 days)</h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                {hasEvents ? `${data.upcoming.length} event${data.upcoming.length === 1 ? "" : "s"} in view.` : "No scheduled events."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("/calendar")}
              className="btn btn-sm btn-outline shrink-0"
            >
              {hasEvents ? "View Calendar" : "+ Add Event"}
            </button>
          </header>
          {hasEvents ? (
            <ul className="divide-y divide-[var(--border)]">
              {data.upcoming.map((e) => {
                const s = fmtEventTime(e.starts_at);
                const en = fmtEventTime(e.ends_at);
                return (
                  <li key={e.id} className="px-4 py-3 flex items-start gap-3 hover:bg-[var(--bg-primary)]/50 transition-colors">
                    <div className="shrink-0 w-14 text-center pt-0.5">
                      <div className="text-[10px] uppercase tracking-widest text-[var(--text-secondary)] font-bold">{s.day.split(" ")[0]}</div>
                      <div className="text-lg font-semibold leading-none text-[var(--text-primary)]">{s.day.split(" ")[2]}</div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[var(--text-primary)] truncate">{e.title}</div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        <Clock className="w-3 h-3" aria-hidden />
                        <span>{s.time}–{en.time}</span>
                        <span className="text-[var(--border)]">·</span>
                        <span>{e.entity_name}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-4 py-5 text-center text-xs text-[var(--text-secondary)]">
              Your calendar is clear for the next 7 days.
            </div>
          )}
        </section>

        {/* Profile freshness nudge */}
        {profileStale && (
          <section className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-soft)] p-4 flex items-start gap-3">
            <div className="shrink-0 w-9 h-9 rounded-lg bg-[var(--bg-primary)] text-[var(--accent)] flex items-center justify-center border border-[var(--border)]">
              <UserCircle className="w-4 h-4" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">Keep your profile current</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {data.profile.emptySections.length > 0 && (
                  <>The agent uses your profile to honor coding style and name people correctly. <span className="text-[var(--text-primary)] font-medium">{data.profile.emptySections.length} section{data.profile.emptySections.length === 1 ? "" : "s"} still empty</span>: {data.profile.emptySections.join(", ")}.</>
                )}
                {data.profile.emptySections.length === 0 && data.profile.daysSinceUpdate != null && data.profile.daysSinceUpdate >= 30 && (
                  <>Your profile hasn&apos;t been updated in {data.profile.daysSinceUpdate} days.</>
                )}
              </p>
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="btn btn-sm btn-primary mt-3 inline-flex items-center gap-1.5"
                >
                  Edit Profile
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </button>
              )}
            </div>
          </section>
        )}

        {/* Empty-state nudge when there's no profile at all */}
        {!data.profile.exists && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 p-4 flex items-start gap-3">
            <div className="shrink-0 w-9 h-9 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
              <UserCircle className="w-4 h-4" aria-hidden />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">Set up your profile</h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Kontexta hands your profile to the agent on every session start: coding rules, roadmap, team roster. Create one to make sessions consistent.
              </p>
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="btn btn-sm btn-primary mt-3 inline-flex items-center gap-1.5"
                >
                  Set Up Profile
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

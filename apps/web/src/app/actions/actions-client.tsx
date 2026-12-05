"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  ExternalLink,
  EyeOff,
  HelpCircle,
  ListChecks,
  MessageSquarePlus,
  RotateCcw,
  RotateCw,
  Search,
  User,
} from "lucide-react";
import { toast } from "sonner";
import type { CalendarEntity, HarvestActionsResult, HarvestedItem } from "kxta-core";
import { AppRail } from "@/components/layout/app-rail";
import { Dialog } from "@/components/ui/dialog";

type GroupBy = "file" | "project" | "owner" | "due";
type KindFilter = "all" | "action" | "question";

interface PromoteModalState {
  item: HarvestedItem;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  entityId: string;
  notes: string;
}

function buildDigestMarkdown(
  groups: Array<{ label: string; items: HarvestedItem[] }>,
): string {
  const lines: string[] = [
    `# Actions & Open Questions (${new Date().toISOString().slice(0, 10)})`,
    "",
  ];
  for (const group of groups) {
    lines.push(`## ${group.label}`);
    for (const item of group.items) {
      const box = item.status === "done" ? "[x]" : "[ ]";
      const kindTag = item.kind === "question" ? "[Question] " : "";
      const metaParts: string[] = [];
      if (item.owners.length > 0) {
        metaParts.push(item.owners.map((o) => `@${o}`).join(" "));
      }
      if (item.due_date) {
        metaParts.push(`due:${item.due_date}`);
      }
      metaParts.push(`(${item.file_path}:${item.line} #${item.file_id})`);
      lines.push(`- ${box} ${kindTag}${item.text} ${metaParts.join(" ")}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

export function ActionsClient() {
  const router = useRouter();
  const [data, setData] = useState<HarvestActionsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Query & filter state
  const [includeJournal, setIncludeJournal] = useState(false);
  const [includeDone, setIncludeDone] = useState(false);
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [onlyOverdueOrStale, setOnlyOverdueOrStale] = useState(false);
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("file");

  // Inline answer editor state
  const [answeringKey, setAnsweringKey] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState("");

  // Calendar promote dialog state
  const [promoteModal, setPromoteModal] = useState<PromoteModalState | null>(null);
  const [calendarEntities, setCalendarEntities] = useState<CalendarEntity[]>([]);
  const [promoting, setPromoting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const fetchActions = useCallback(async (forceRefresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("status", "all");
      if (includeJournal) params.set("include_journal", "1");
      if (forceRefresh) params.set("refresh", "1");
      const res = await fetch(`/api/actions?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as HarvestActionsResult;
      if (abortRef.current === controller && !controller.signal.aborted) {
        setData(json);
      }
    } catch (e: any) {
      if (e?.name === "AbortError" || controller.signal.aborted) return;
      toast.error(`Failed to load harvested actions: ${e?.message ?? "Error"}`);
    } finally {
      if (abortRef.current === controller && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [includeJournal]);

  useEffect(() => {
    void fetchActions(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchActions]);

  const notifyActionsChanged = () => {
    window.dispatchEvent(new Event("kontexta:actions-changed"));
  };

  const applyResolve = async (
    item: HarvestedItem,
    operation: "complete" | "reopen" | "answer" | "dismiss" | "undismiss",
    extra?: { answer?: string; reason?: string },
  ) => {
    setBusyKey(item.item_key);
    try {
      const body =
        operation === "dismiss" || operation === "undismiss"
          ? { operation, item_key: item.item_key, reason: extra?.reason }
          : {
              operation,
              file_id: item.file_id,
              line: item.line,
              line_hash: item.line_hash,
              answer: extra?.answer,
            };

      const res = await fetch("/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) {
        toast.error("Source file changed — refreshing actions list");
        await fetchActions(true);
        return;
      }
      if (!res.ok) {
        throw new Error(json?.error ?? `HTTP ${res.status}`);
      }

      if (operation === "answer") {
        setAnsweringKey(null);
        setAnswerText("");
        toast.success("Resolution saved to source file");
      } else if (operation === "complete") {
        toast.success("Marked done in source file");
      } else if (operation === "reopen") {
        toast.success("Reopened in source file");
      } else if (operation === "dismiss") {
        toast.success("Dismissed from open queue");
      } else {
        toast.success("Restored to open queue");
      }

      notifyActionsChanged();
      await fetchActions(true);
    } catch (e: any) {
      toast.error(e?.message ?? "Action update failed");
    } finally {
      setBusyKey(null);
    }
  };

  const openPromoteDialog = async (item: HarvestedItem) => {
    const today = new Date().toISOString().slice(0, 10);
    setPromoteModal({
      item,
      title: item.text,
      date: item.due_date ?? today,
      startTime: "09:00",
      endTime: "10:00",
      entityId: "auto",
      notes: `Source: ${item.file_path}:${item.line} (#${item.file_id})`,
    });

    try {
      const res = await fetch("/api/calendar/entities?active_only=true", { cache: "no-store" });
      if (res.ok) {
        const list = (await res.json()) as CalendarEntity[];
        setCalendarEntities(Array.isArray(list) ? list : []);
      }
    } catch {
      // Optional entity list; server auto-creates "Action Items" if needed
    }
  };

  const submitPromote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteModal) return;
    const startMs = Date.parse(`${promoteModal.date}T${promoteModal.startTime}:00`);
    const endMs = Date.parse(`${promoteModal.date}T${promoteModal.endTime}:00`);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      toast.error("End time must be after start time");
      return;
    }
    setPromoting(true);
    try {
      const starts_at = new Date(startMs).toISOString();
      const ends_at = new Date(endMs).toISOString();
      const payload: Record<string, unknown> = {
        operation: "promote_calendar",
        title: promoteModal.title,
        starts_at,
        ends_at,
        type: promoteModal.item.kind === "question" ? "question_followup" : "action_item",
        notes: promoteModal.notes,
        original_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
      if (promoteModal.entityId !== "auto") {
        payload.entity_id = Number(promoteModal.entityId);
      }

      const res = await fetch("/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error ?? `HTTP ${res.status}`);

      toast.success(`Scheduled in Calendar (${json?.entity?.name ?? "Action Items"})`);
      setPromoteModal(null);
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to schedule event");
    } finally {
      setPromoting(false);
    }
  };

  const filteredItems = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.items.filter((item) => {
      if (item.status === "done" && !includeDone) return false;
      if (item.status === "dismissed" && !includeDismissed) return false;
      if (!includeDone && !includeDismissed && item.status !== "open") return false;
      if (onlyOverdueOrStale && !(item.is_overdue || item.is_stale)) return false;
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (projectFilter === "kb" && item.project_id !== null) return false;
      if (
        projectFilter !== "all" &&
        projectFilter !== "kb" &&
        String(item.project_id) !== projectFilter
      ) {
        return false;
      }
      if (ownerFilter !== "all" && !item.owners.includes(ownerFilter)) return false;
      if (tagFilter !== "all" && !item.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = [
          item.text,
          item.file_title,
          item.file_path,
          item.section ?? "",
          item.project_name ?? "",
          ...item.owners.map((o) => `@${o}`),
          ...item.tags,
        ]
          .join("\n")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    data,
    includeDone,
    includeDismissed,
    onlyOverdueOrStale,
    kindFilter,
    projectFilter,
    ownerFilter,
    tagFilter,
    searchQuery,
  ]);

  const groupedItems = useMemo(() => {
    const map = new Map<string, { key: string; label: string; sub?: string; fileId?: number; items: HarvestedItem[] }>();
    for (const item of filteredItems) {
      let key = "";
      let label = "";
      let sub: string | undefined;
      let fileId: number | undefined;

      if (groupBy === "file") {
        key = `file:${item.file_id}`;
        label = item.file_title;
        sub = `${item.file_path} · #${item.file_id}`;
        fileId = item.file_id;
      } else if (groupBy === "project") {
        key = item.project_id === null ? "proj:kb" : `proj:${item.project_id}`;
        label = item.project_name ?? "Knowledge Base";
      } else if (groupBy === "owner") {
        key = item.owners.length > 0 ? `owner:${item.owners[0]}` : "owner:__unassigned";
        label = item.owners.length > 0 ? `@${item.owners[0]}` : "Unassigned";
      } else {
        key = item.due_date ? `due:${item.due_date}` : "due:__none";
        label = item.due_date ? `Due ${item.due_date}` : "No due date";
      }

      const existing = map.get(key);
      if (existing) existing.items.push(item);
      else map.set(key, { key, label, sub, fileId, items: [item] });
    }
    return Array.from(map.values());
  }, [filteredItems, groupBy]);

  const handleCopyDigest = async () => {
    if (groupedItems.length === 0) {
      toast.info("No matching items to copy");
      return;
    }
    try {
      await navigator.clipboard.writeText(buildDigestMarkdown(groupedItems));
      toast.success(`Copied digest (${filteredItems.length} item${filteredItems.length === 1 ? "" : "s"})`);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  const summary = data?.summary;
  const staleOrOverdueCount = summary?.attention_total ?? 0;

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 border-b border-[var(--border)] bg-[var(--bg-secondary)]/85 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
            Vault
          </button>
          <div className="flex items-center gap-2 font-bold text-sm tracking-wide">
            <ListChecks className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            <span>Actions &amp; Open Questions</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIncludeJournal((v) => !v)}
            aria-pressed={includeJournal}
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${
              includeJournal
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "btn-outline"
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" aria-hidden />
            Journal
          </button>
          <button
            type="button"
            onClick={() => setIncludeDone((v) => !v)}
            aria-pressed={includeDone}
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${
              includeDone
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "btn-outline"
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden />
            Done{summary?.done_total ? ` (${summary.done_total})` : ""}
          </button>
          <button
            type="button"
            onClick={() => setIncludeDismissed((v) => !v)}
            aria-pressed={includeDismissed}
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${
              includeDismissed
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "btn-outline"
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" aria-hidden />
            Dismissed{summary?.dismissed_total ? ` (${summary.dismissed_total})` : ""}
          </button>
          <button
            type="button"
            onClick={() => void handleCopyDigest()}
            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
            title="Copy filtered items as Markdown digest"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden />
            Copy Digest
          </button>
          <button
            type="button"
            onClick={() => void fetchActions(true)}
            disabled={loading}
            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
            title="Rescan vault"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
            Refresh
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        <AppRail openActionsCount={summary?.open_total ?? 0} />

        <div className="flex-1 overflow-y-auto">
          <main className="max-w-5xl w-full mx-auto p-6 space-y-5">
            {/* Summary strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => {
                  setKindFilter("action");
                  setOnlyOverdueOrStale(false);
                }}
                className={`p-3.5 rounded-xl border text-left transition-all ${
                  kindFilter === "action" && !onlyOverdueOrStale
                    ? "border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">Open Actions</div>
                <div className="text-xl font-bold mt-1 text-[var(--accent)]">
                  {summary?.open_actions ?? 0}
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKindFilter("question");
                  setOnlyOverdueOrStale(false);
                }}
                className={`p-3.5 rounded-xl border text-left transition-all ${
                  kindFilter === "question" && !onlyOverdueOrStale
                    ? "border-[var(--accent)] ring-1 ring-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">Open Questions</div>
                <div className="text-xl font-bold mt-1 text-sky-500">
                  {summary?.open_questions ?? 0}
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOnlyOverdueOrStale((v) => !v);
                  setKindFilter("all");
                }}
                className={`p-3.5 rounded-xl border text-left transition-all ${
                  onlyOverdueOrStale
                    ? "border-[var(--danger)] ring-1 ring-[var(--danger)] bg-[var(--danger-soft)]"
                    : "border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">Overdue / Stale</div>
                <div
                  className={`text-xl font-bold mt-1 ${
                    staleOrOverdueCount > 0 ? "text-[var(--danger)]" : "text-emerald-500"
                  }`}
                >
                  {staleOrOverdueCount}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setIncludeDone((v) => !v)}
                className={`p-3.5 rounded-xl border text-left transition-all ${
                  includeDone
                    ? "border-emerald-500/60 bg-emerald-500/10"
                    : "border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Completed · {summary?.total_scanned_files ?? 0} files
                </div>
                <div className="text-xl font-bold mt-1 text-emerald-500">
                  {summary?.done_total ?? 0}
                </div>
              </button>
            </div>

            {/* Filter toolbar */}
            <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/40">
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  className="w-3.5 h-3.5 text-[var(--text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter tasks, questions, @owner, file, section..."
                  className="w-full h-8 pl-8 pr-3 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div className="inline-flex rounded-lg border border-[var(--border)] overflow-hidden text-xs">
                {(["all", "action", "question"] as KindFilter[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKindFilter(k)}
                    className={`px-2.5 h-8 font-medium transition-colors ${
                      kindFilter === k
                        ? "bg-[var(--accent)] text-white dark:text-[#090D16]"
                        : "bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {k === "all" ? "All" : k === "action" ? "Actions" : "Questions"}
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]"
              >
                <option value="all">All scopes</option>
                {data?.facets.projects.map((p) => {
                  const val = p.id === null ? "kb" : String(p.id);
                  return (
                    <option key={val} value={val}>
                      {p.name} ({p.count})
                    </option>
                  );
                })}
              </select>

              <select
                aria-label="Filter by owner"
                value={ownerFilter}
                onChange={(e) => setOwnerFilter(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]"
              >
                <option value="all">All owners</option>
                {data?.facets.owners.map((o) => (
                  <option key={o.name} value={o.name}>
                    @{o.name} ({o.count})
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by tag"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]"
              >
                <option value="all">All tags</option>
                {data?.facets.tags.map((t) => (
                  <option key={t.name} value={t.name}>
                    #{t.name} ({t.count})
                  </option>
                ))}
              </select>

              <select
                aria-label="Group items by"
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                className="h-8 px-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]"
              >
                <option value="file">Group: File</option>
                <option value="project">Group: Project</option>
                <option value="owner">Group: Owner</option>
                <option value="due">Group: Due date</option>
              </select>
            </div>

            {loading ? (
              <div className="py-16 text-center text-sm text-[var(--text-secondary)]">
                Scanning vault for action items and open questions…
              </div>
            ) : groupedItems.length === 0 ? (
              <div className="py-16 text-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" aria-hidden />
                <div className="text-sm font-semibold">Inbox zero for current filters</div>
                <p className="text-xs text-[var(--text-secondary)]">
                  No open items matched. Try toggling Journal or Done, or clearing active filters.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {groupedItems.map((group) => (
                  <section
                    key={group.key}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/40 overflow-hidden"
                  >
                    <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/70 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-bold truncate">{group.label}</span>
                        {group.sub && (
                          <span className="text-[11px] font-mono text-[var(--text-tertiary)] truncate">
                            {group.sub}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                          {group.items.length} item{group.items.length === 1 ? "" : "s"}
                        </span>
                        {group.fileId && (
                          <button
                            type="button"
                            onClick={() => router.push(`/?file=${group.fileId}`)}
                            className="btn btn-sm btn-outline text-[11px] h-6 px-2 inline-flex items-center gap-1"
                          >
                            Open
                            <ExternalLink className="w-3 h-3" aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="divide-y divide-[var(--border)]">
                      {group.items.map((item) => {
                        const isBusy = busyKey === item.item_key;
                        const isAnswering = answeringKey === item.item_key;
                        return (
                          <div key={item.item_key} className="px-4 py-3 space-y-2">
                            <div className="flex items-start gap-3">
                              <button
                                type="button"
                                disabled={isBusy || item.dismissed}
                                onClick={() =>
                                  void applyResolve(
                                    item,
                                    item.status === "done" ? "reopen" : "complete",
                                  )
                                }
                                aria-label={
                                  item.status === "done" ? "Reopen item" : "Mark item complete"
                                }
                                title={
                                  item.dismissed
                                    ? "Restore item first"
                                    : item.status === "done"
                                      ? "Reopen"
                                      : "Mark done"
                                }
                                className="mt-0.5 text-[var(--text-secondary)] hover:text-[var(--accent)] disabled:opacity-40 transition-colors shrink-0"
                              >
                                {item.status === "done" ? (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-500" aria-hidden />
                                ) : (
                                  <Circle className="w-4 h-4" aria-hidden />
                                )}
                              </button>

                              <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                      item.kind === "question"
                                        ? "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                                        : "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border-strong)]"
                                    }`}
                                  >
                                    {item.kind === "question" && (
                                      <HelpCircle className="w-2.5 h-2.5" aria-hidden />
                                    )}
                                    {item.marker ?? (item.kind === "question" ? "Question" : "Action")}
                                  </span>

                                  {item.priority && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[var(--danger-soft)] text-[var(--danger)]">
                                      {item.priority}
                                    </span>
                                  )}

                                  {item.owners.map((owner) => (
                                    <button
                                      key={owner}
                                      type="button"
                                      onClick={() =>
                                        setOwnerFilter((cur) => (cur === owner ? "all" : owner))
                                      }
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)]"
                                    >
                                      <User className="w-2.5 h-2.5" aria-hidden />@{owner}
                                    </button>
                                  ))}

                                  {item.due_date && (
                                    <span
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono ${
                                        item.is_overdue
                                          ? "bg-[var(--danger-soft)] text-[var(--danger)] font-bold"
                                          : "bg-[var(--bg-primary)] text-[var(--text-secondary)] border border-[var(--border)]"
                                      }`}
                                    >
                                      <Clock className="w-2.5 h-2.5" aria-hidden />
                                      {item.is_overdue ? `Overdue ${item.due_date}` : `Due ${item.due_date}`}
                                    </span>
                                  )}

                                  {item.is_stale && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 text-amber-400">
                                      Stale {item.age_days}d
                                    </span>
                                  )}
                                </div>

                                <p
                                  className={`text-sm leading-relaxed break-words ${
                                    item.status === "done" || item.dismissed
                                      ? "line-through text-[var(--text-tertiary)]"
                                      : "text-[var(--text-primary)]"
                                  }`}
                                >
                                  {item.text}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-tertiary)]">
                                  <button
                                    type="button"
                                    onClick={() => router.push(`/?file=${item.file_id}`)}
                                    className="font-mono hover:text-[var(--accent)] transition-colors"
                                  >
                                    #{item.file_id} · {item.file_title}:{item.line}
                                  </button>
                                  {item.section && <span>in {item.section}</span>}
                                  {item.project_name && (
                                    <span className="px-1.5 py-0.2 rounded bg-[var(--bg-primary)] border border-[var(--border)]">
                                      {item.project_name}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {!item.dismissed && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setAnsweringKey(isAnswering ? null : item.item_key);
                                      setAnswerText("");
                                    }}
                                    className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
                                    title="Record answer or resolution note in source file"
                                  >
                                    <MessageSquarePlus className="w-3 h-3" aria-hidden />
                                    Answer
                                  </button>
                                )}

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void openPromoteDialog(item)}
                                  className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
                                  title="Schedule on Calendar"
                                >
                                  <CalendarPlus className="w-3 h-3" aria-hidden />
                                  Schedule
                                </button>

                                {item.dismissed ? (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void applyResolve(item, "undismiss")}
                                    className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
                                  >
                                    <RotateCcw className="w-3 h-3" aria-hidden />
                                    Restore
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void applyResolve(item, "dismiss")}
                                    className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                                    title="Dismiss from open queue"
                                  >
                                    <EyeOff className="w-3 h-3" aria-hidden />
                                  </button>
                                )}
                              </div>
                            </div>

                            {isAnswering && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (!answerText.trim()) return;
                                  void applyResolve(item, "answer", { answer: answerText });
                                }}
                                className="ml-7 flex flex-wrap items-center gap-2 pt-1"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={answerText}
                                  onChange={(e) => setAnswerText(e.target.value)}
                                  placeholder="Enter answer or resolution note..."
                                  className="flex-1 min-w-[220px] h-8 px-2.5 text-xs rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                                />
                                <button
                                  type="submit"
                                  disabled={isBusy || !answerText.trim()}
                                  className="btn btn-sm btn-primary text-xs h-8 inline-flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" aria-hidden />
                                  Save Resolution
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAnsweringKey(null);
                                    setAnswerText("");
                                  }}
                                  className="btn btn-sm btn-outline text-xs h-8"
                                >
                                  Cancel
                                </button>
                              </form>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </main>
        </div>
      </div>

      <Dialog
        open={promoteModal !== null}
        onClose={() => setPromoteModal(null)}
        title="Schedule Action in Calendar"
        description="Creates a calendar event linked back to the source note."
      >
        {promoteModal && (
          <form onSubmit={(e) => void submitPromote(e)} className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-[var(--text-secondary)]">Event Title</label>
              <input
                type="text"
                required
                value={promoteModal.title}
                onChange={(e) =>
                  setPromoteModal((m) => (m ? { ...m, title: e.target.value } : null))
                }
                className="w-full h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Date</label>
                <input
                  type="date"
                  required
                  value={promoteModal.date}
                  onChange={(e) =>
                    setPromoteModal((m) => (m ? { ...m, date: e.target.value } : null))
                  }
                  className="w-full h-9 px-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Start</label>
                <input
                  type="time"
                  required
                  value={promoteModal.startTime}
                  onChange={(e) =>
                    setPromoteModal((m) => (m ? { ...m, startTime: e.target.value } : null))
                  }
                  className="w-full h-9 px-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">End</label>
                <input
                  type="time"
                  required
                  value={promoteModal.endTime}
                  onChange={(e) =>
                    setPromoteModal((m) => (m ? { ...m, endTime: e.target.value } : null))
                  }
                  className="w-full h-9 px-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[var(--text-secondary)]">Calendar Entity</label>
              <select
                value={promoteModal.entityId}
                onChange={(e) =>
                  setPromoteModal((m) => (m ? { ...m, entityId: e.target.value } : null))
                }
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
              >
                <option value="auto">Action Items (auto-create if missing)</option>
                {calendarEntities.map((ent) => (
                  <option key={ent.id} value={String(ent.id)}>
                    {ent.name}
                    {ent.kind ? ` (${ent.kind})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[var(--text-secondary)]">Notes</label>
              <textarea
                rows={3}
                value={promoteModal.notes}
                onChange={(e) =>
                  setPromoteModal((m) => (m ? { ...m, notes: e.target.value } : null))
                }
                className="w-full p-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPromoteModal(null)}
                className="btn btn-sm btn-outline"
              >
                Cancel
              </button>
              <button type="submit" disabled={promoting} className="btn btn-sm btn-primary">
                {promoting ? "Scheduling…" : "Add to Calendar"}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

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
  FileText,
  HelpCircle,
  Info,
  ListChecks,
  MessageSquarePlus,
  RotateCcw,
  RotateCw,
  Search,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { CalendarEntity, HarvestActionsResult, HarvestedItem } from "kxta-core";
import { AppRail } from "@/components/layout/app-rail";
import { Dialog } from "@/components/ui/dialog";
import { ActionContextDrawer } from "@/components/actions/action-context-drawer";

type StatusTab = "open" | "attention" | "done" | "dismissed";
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

const EXAMPLE_MARKDOWN = `## Project Next Steps
- [ ] Draft rollout plan @alex due:2026-12-20 P1
TODO: Confirm API rate limits before launch

## Open Questions
QUESTION: Should webhooks retry on 429 responses?`;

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
  const [showGuide, setShowGuide] = useState(false);

  // Query & filter state
  const [includeJournal, setIncludeJournal] = useState(false);
  const [statusTab, setStatusTab] = useState<StatusTab>("open");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("file");

  // Inline answer / resolution editor state
  const [answeringKey, setAnsweringKey] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState("");

  // Calendar promote dialog state
  const [promoteModal, setPromoteModal] = useState<PromoteModalState | null>(null);
  const [calendarEntities, setCalendarEntities] = useState<CalendarEntity[]>([]);
  const [promoting, setPromoting] = useState(false);

  // Note Context Drawer state
  const [previewItem, setPreviewItem] = useState<HarvestedItem | null>(null);
  const [previewContent, setPreviewContent] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const fileCacheRef = useRef<Map<number, string>>(new Map());
  const previewItemRef = useRef<HarvestedItem | null>(null);
  previewItemRef.current = previewItem;

  const loadPreviewFile = useCallback(async (fileId: number, force = false) => {
    if (!force && fileCacheRef.current.has(fileId)) {
      previewAbortRef.current?.abort();
      setPreviewContent(fileCacheRef.current.get(fileId) ?? "");
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    setPreviewLoading(true);
    setPreviewError(null);
    if (!force) setPreviewContent(null);

    try {
      const res = await fetch(`/api/files/${fileId}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? `HTTP ${res.status}`);
      }
      const fileData = await res.json();
      if (previewAbortRef.current !== controller || controller.signal.aborted) return;
      const content = typeof fileData?.content === "string" ? fileData.content : "";
      fileCacheRef.current.set(fileId, content);
      setPreviewContent(content);
    } catch (e: any) {
      if (e?.name === "AbortError" || controller.signal.aborted) return;
      setPreviewError(e?.message ?? "Failed to load source note");
    } finally {
      if (previewAbortRef.current === controller && !controller.signal.aborted) {
        setPreviewLoading(false);
      }
    }
  }, []);

  const openPreview = useCallback(
    (item: HarvestedItem) => {
      setPreviewItem(item);
      void loadPreviewFile(item.file_id, false);
    },
    [loadPreviewFile],
  );

  const closePreview = useCallback(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewItem(null);
    setPreviewContent(null);
    setPreviewError(null);
    setPreviewLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort();
    };
  }, []);

  const fetchActions = useCallback(async (forceRefresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    if (forceRefresh) {
      fileCacheRef.current.clear();
      if (previewItemRef.current) {
        void loadPreviewFile(previewItemRef.current.file_id, true);
      }
    }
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
      toast.error(`Failed to load actions: ${e?.message ?? "Error"}`);
    } finally {
      if (abortRef.current === controller && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [includeJournal, loadPreviewFile]);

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
  ): Promise<boolean> => {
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
        toast.error("Source note changed — refreshing actions list");
        await fetchActions(true);
        return false;
      }
      if (!res.ok) {
        throw new Error(json?.error ?? `HTTP ${res.status}`);
      }

      if (operation === "answer") {
        setAnsweringKey(null);
        setAnswerText("");
        toast.success("Saved resolution directly to source note");
      } else if (operation === "complete") {
        toast.success("Marked done in source note");
      } else if (operation === "reopen") {
        toast.success("Reopened in source note");
      } else if (operation === "dismiss") {
        toast.success("Hidden from Actions (source note untouched)");
      } else {
        toast.success("Restored to Open list");
      }

      notifyActionsChanged();
      await fetchActions(true);
      return true;
    } catch (e: any) {
      toast.error(e?.message ?? "Action update failed");
      return false;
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

  const clearFilters = () => {
    setSearchQuery("");
    setKindFilter("all");
    setProjectFilter("all");
    setOwnerFilter("all");
    setTagFilter("all");
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    kindFilter !== "all" ||
    projectFilter !== "all" ||
    ownerFilter !== "all" ||
    tagFilter !== "all";

  // Items matching the current status tab and non-kind filters (used for live All/Tasks/Questions counts).
  const statusScopedItems = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.items.filter((item) => {
      if (statusTab === "open" && item.status !== "open") return false;
      if (statusTab === "attention" && !(item.status === "open" && (item.is_overdue || item.is_stale))) {
        return false;
      }
      if (statusTab === "done" && item.status !== "done") return false;
      if (statusTab === "dismissed" && item.status !== "dismissed") return false;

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
  }, [data, statusTab, projectFilter, ownerFilter, tagFilter, searchQuery]);

  const kindCounts = useMemo(() => {
    let action = 0;
    let question = 0;
    for (const item of statusScopedItems) {
      if (item.kind === "question") question++;
      else action++;
    }
    return { all: statusScopedItems.length, action, question };
  }, [statusScopedItems]);

  const filteredItems = useMemo(() => {
    if (kindFilter === "all") return statusScopedItems;
    return statusScopedItems.filter((item) => item.kind === kindFilter);
  }, [statusScopedItems, kindFilter]);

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
      toast.success(`Copied ${filteredItems.length} item${filteredItems.length === 1 ? "" : "s"} as Markdown`);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  };

  const handleCopyExample = async () => {
    try {
      await navigator.clipboard.writeText(EXAMPLE_MARKDOWN);
      toast.success("Copied Markdown example");
    } catch {
      toast.error("Failed to copy example");
    }
  };

  const summary = data?.summary;
  const activePreviewItem = useMemo(() => {
    if (!previewItem) return null;
    const match =
      data?.items.find((i) => i.item_key === previewItem.item_key) ??
      data?.items.find((i) => i.file_id === previewItem.file_id && i.line === previewItem.line);
    return match ?? previewItem;
  }, [previewItem, data]);
  const attentionCount = summary?.attention_total ?? 0;
  const vaultHasZeroItems =
    summary !== undefined &&
    summary.open_total === 0 &&
    summary.done_total === 0 &&
    summary.dismissed_total === 0;

  const showProjectFilter = (data?.facets.projects.length ?? 0) > 1 || projectFilter !== "all";
  const showOwnerFilter = (data?.facets.owners.length ?? 0) > 0 || ownerFilter !== "all";
  const showTagFilter = (data?.facets.tags.length ?? 0) > 0 || tagFilter !== "all";

  const statusTabs: Array<{
    id: StatusTab;
    label: string;
    count: number;
    title?: string;
    danger?: boolean;
  }> = [
    { id: "open", label: "Open", count: summary?.open_total ?? 0, title: "Active tasks and unanswered questions" },
    {
      id: "attention",
      label: "Needs Attention",
      count: attentionCount,
      title: "Overdue or untouched for 14+ days",
      danger: attentionCount > 0,
    },
    { id: "done", label: "Completed", count: summary?.done_total ?? 0, title: "Checked off or resolved in notes" },
    {
      id: "dismissed",
      label: "Hidden",
      count: summary?.dismissed_total ?? 0,
      title: "Hidden from Actions without editing source notes",
    },
  ];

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
            <span>Actions</span>
          </div>
          {summary && (
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)]">
              {summary.total_scanned_files} note{summary.total_scanned_files === 1 ? "" : "s"} scanned
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            aria-expanded={showGuide}
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${
              showGuide
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "btn-outline"
            }`}
          >
            <Info className="w-3.5 h-3.5" aria-hidden />
            How it works
          </button>
          <button
            type="button"
            onClick={() => setIncludeJournal((v) => !v)}
            aria-pressed={includeJournal}
            title="Also scan daily journal notes"
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${
              includeJournal
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "btn-outline"
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" aria-hidden />
            Include Journals
          </button>
          <button
            type="button"
            onClick={() => void handleCopyDigest()}
            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
            title="Copy visible items as Markdown checklist"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden />
            Copy List
          </button>
          <button
            type="button"
            onClick={() => void fetchActions(true)}
            disabled={loading}
            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
            title="Rescan all notes for tasks and questions"
          >
            <RotateCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
            Rescan
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        <AppRail openActionsCount={summary?.open_total ?? 0} />

        <div className="flex-1 overflow-y-auto">
          <main className="max-w-5xl w-full mx-auto p-6 space-y-5">
            {/* Plain-English intro */}
            <div className="space-y-1">
              <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
                Actions &amp; Open Questions
              </h1>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                Collected automatically from Markdown checkboxes, <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">TODO:</code> markers, and open questions across your notes. Checking off or answering updates the source note directly.
              </p>
            </div>

            {/* Collapsible syntax & action guide */}
            {showGuide && (
              <section
                aria-label="How Actions works"
                className="p-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-secondary)]/70 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs"
              >
                <div className="space-y-1.5">
                  <div className="font-bold text-[var(--accent)]">Tasks detected</div>
                  <ul className="space-y-1 text-[var(--text-secondary)] font-mono text-[11px]">
                    <li>- [ ] Finish launch checklist</li>
                    <li>TODO: Review migration SQL</li>
                    <li>ACTION: Sync with API team</li>
                    <li>FIXME: Handle expired token</li>
                  </ul>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-sky-400">Questions detected</div>
                  <ul className="space-y-1 text-[var(--text-secondary)] font-mono text-[11px]">
                    <li>QUESTION: Keep legacy endpoint?</li>
                    <li>OPEN QUESTION: Rollout window?</li>
                    <li>TBD: Default retry limit</li>
                    <li>## Open Questions + bullet lines</li>
                  </ul>
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-[var(--text-primary)]">Tags &amp; controls</div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Add <code className="font-mono">@owner</code>, <code className="font-mono">due:YYYY-MM-DD</code>, or <code className="font-mono">P0</code>/<code className="font-mono">P1</code>/<code className="font-mono">P2</code> inline.
                    <strong className="text-[var(--text-primary)]"> Check / Resolve</strong> edits the note, <strong className="text-[var(--text-primary)]">Hide</strong> removes noise without touching the note, and <strong className="text-[var(--text-primary)]">Schedule</strong> creates a Calendar event.
                  </p>
                </div>
              </section>
            )}

            {/* Unified status tab bar */}
            <div
              role="tablist"
              aria-label="Action status"
              className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50"
            >
              {statusTabs.map((tab) => {
                const active = statusTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={tab.title}
                    onClick={() => setStatusTab(tab.id)}
                    className={`flex-1 min-w-[120px] px-3 py-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-2 ${
                      active
                        ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-sm border border-[var(--border-strong)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]/40 border border-transparent"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[11px] font-mono ${
                        tab.danger
                          ? "bg-[var(--danger-soft)] text-[var(--danger)]"
                          : active
                            ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                            : "bg-[var(--bg-secondary)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Simplified filter toolbar with progressive disclosure */}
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
                  placeholder="Search items, notes, @owner..."
                  className="w-full h-8 pl-8 pr-8 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden />
                  </button>
                )}
              </div>

              <div className="inline-flex rounded-lg border border-[var(--border)] overflow-hidden text-xs">
                {(["all", "action", "question"] as KindFilter[]).map((k) => {
                  const count =
                    k === "all" ? kindCounts.all : k === "action" ? kindCounts.action : kindCounts.question;
                  const label = k === "all" ? "All" : k === "action" ? "Tasks" : "Questions";
                  return (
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
                      {label} ({count})
                    </button>
                  );
                })}
              </div>

              <select
                aria-label="Group items by"
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as GroupBy)}
                className="h-8 px-2.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]"
              >
                <option value="file">Group: Note</option>
                <option value="project">Group: Project</option>
                <option value="owner">Group: Owner</option>
                <option value="due">Group: Due date</option>
              </select>

              {showProjectFilter && (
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
              )}

              {showOwnerFilter && (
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
              )}

              {showTagFilter && (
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
              )}

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="btn btn-sm btn-outline text-xs h-8 inline-flex items-center gap-1"
                >
                  <X className="w-3 h-3" aria-hidden />
                  Clear filters
                </button>
              )}
            </div>

            {loading ? (
              <div className="py-16 text-center text-sm text-[var(--text-secondary)]">
                Scanning notes for tasks and open questions…
              </div>
            ) : groupedItems.length === 0 ? (
              vaultHasZeroItems ? (
                <div className="p-6 sm:p-8 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 space-y-4">
                  <div className="flex items-start gap-3">
                    <FileText className="w-6 h-6 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden />
                    <div className="space-y-1">
                      <h2 className="text-sm font-bold text-[var(--text-primary)]">
                        No tasks or open questions found yet
                      </h2>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        Actions automatically scans Markdown notes in your Vault and linked projects. Add checkboxes, <code className="font-mono">TODO:</code> lines, or <code className="font-mono">QUESTION:</code> items to any note and they will appear here.
                      </p>
                    </div>
                  </div>

                  <div className="relative rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3.5 font-mono text-xs text-[var(--text-secondary)] whitespace-pre-wrap">
                    <button
                      type="button"
                      onClick={() => void handleCopyExample()}
                      className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1 float-right ml-2"
                    >
                      <Copy className="w-3 h-3" aria-hidden />
                      Copy example
                    </button>
                    {EXAMPLE_MARKDOWN}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => router.push("/")}
                      className="btn btn-sm btn-primary text-xs inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden />
                      Open Vault
                    </button>
                    {!includeJournal && (
                      <button
                        type="button"
                        onClick={() => setIncludeJournal(true)}
                        className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1.5"
                      >
                        <CalendarDays className="w-3.5 h-3.5" aria-hidden />
                        Also scan Journals
                      </button>
                    )}
                  </div>
                </div>
              ) : hasActiveFilters ? (
                <div className="py-14 px-6 text-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 space-y-3">
                  <Search className="w-7 h-7 text-[var(--text-tertiary)] mx-auto" aria-hidden />
                  <div className="space-y-1">
                    <div className="text-sm font-semibold">No items match your filters</div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Try clearing your search or resetting active filters.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1.5"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden />
                    Clear all filters
                  </button>
                </div>
              ) : (
                <div className="py-14 px-6 text-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 space-y-3">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" aria-hidden />
                  {statusTab === "open" ? (
                    <>
                      <div className="space-y-1">
                        <div className="text-sm font-semibold">All caught up!</div>
                        <p className="text-xs text-[var(--text-secondary)]">
                          No open tasks or unanswered questions right now.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {(summary?.done_total ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => setStatusTab("done")}
                            className="btn btn-sm btn-outline text-xs"
                          >
                            View Completed ({summary?.done_total})
                          </button>
                        )}
                        {!includeJournal && (
                          <button
                            type="button"
                            onClick={() => setIncludeJournal(true)}
                            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
                          >
                            <CalendarDays className="w-3.5 h-3.5" aria-hidden />
                            Also scan Journals
                          </button>
                        )}
                      </div>
                    </>
                  ) : statusTab === "attention" ? (
                    <div className="space-y-1">
                      <div className="text-sm font-semibold">Nothing overdue or untouched</div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        No open items have passed their due date or sat in notes untouched for 14+ days.
                      </p>
                    </div>
                  ) : statusTab === "done" ? (
                    <div className="space-y-1">
                      <div className="text-sm font-semibold">No completed items yet</div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Check off a task or resolve a question in the Open tab to see completed work here.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="text-sm font-semibold">No hidden items</div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        Items you hide are removed from your Open queue without editing the source notes.
                      </p>
                    </div>
                  )}
                </div>
              )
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
                            title={`Open note in Vault (#${group.fileId})`}
                          >
                            Open note
                            <ExternalLink className="w-3 h-3" aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="divide-y divide-[var(--border)]">
                      {group.items.map((item) => {
                        const isBusy = busyKey === item.item_key;
                        const isAnswering = answeringKey === item.item_key;
                        const badgeTooltip = item.marker
                          ? `Detected from "${item.marker}"`
                          : item.kind === "question"
                            ? "Detected open question"
                            : "Detected task";
                        return (
                          <div
                            key={item.item_key}
                            className={`px-4 py-3 space-y-2 transition-colors ${
                              activePreviewItem?.item_key === item.item_key
                                ? "bg-[var(--accent-soft)]/35"
                                : ""
                            }`}
                          >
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
                                      ? "Reopen in source note"
                                      : "Mark done in source note"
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
                                    title={badgeTooltip}
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                      item.kind === "question"
                                        ? "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                                        : "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border-strong)]"
                                    }`}
                                  >
                                    {item.kind === "question" && (
                                      <HelpCircle className="w-2.5 h-2.5" aria-hidden />
                                    )}
                                    {item.kind === "question" ? "Question" : "Task"}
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
                                      title={`Filter by @${owner}`}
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
                                    <span
                                      title={`Source note last updated ${item.age_days} days ago`}
                                      className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 text-amber-400"
                                    >
                                      Untouched {item.age_days}d
                                    </span>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => openPreview(item)}
                                  title="Click to pull up the full Markdown note"
                                  className={`block w-full text-left text-sm leading-relaxed break-words hover:text-[var(--accent)] transition-colors ${
                                    item.status === "done" || item.dismissed
                                      ? "line-through text-[var(--text-tertiary)]"
                                      : "text-[var(--text-primary)]"
                                  }`}
                                >
                                  {item.text}
                                </button>

                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-tertiary)]">
                                  <button
                                    type="button"
                                    onClick={() => router.push(`/?file=${item.file_id}`)}
                                    title={`Open note in Vault (#${item.file_id})`}
                                    className="inline-flex items-center gap-1 hover:text-[var(--accent)] transition-colors"
                                  >
                                    <span>{item.file_title} · line {item.line}</span>
                                    <ExternalLink className="w-2.5 h-2.5" aria-hidden />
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
                                    title="Write answer or resolution into the source note"
                                  >
                                    <MessageSquarePlus className="w-3 h-3" aria-hidden />
                                    {item.kind === "question" ? "Answer" : "Resolve"}
                                  </button>
                                )}

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void openPromoteDialog(item)}
                                  className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
                                  title="Create a Calendar event for this item"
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
                                    title="Return item to your Actions list"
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
                                    title="Hide from Actions without changing the source note"
                                  >
                                    <EyeOff className="w-3 h-3" aria-hidden />
                                    Hide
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
                                  placeholder={
                                    item.kind === "question"
                                      ? "Write your answer (saved into the source note and marked resolved)..."
                                      : "Add a resolution note (saved into the source note and marked done)..."
                                  }
                                  className="flex-1 min-w-[240px] h-8 px-2.5 text-xs rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                                />
                                <button
                                  type="submit"
                                  disabled={isBusy || !answerText.trim()}
                                  className="btn btn-sm btn-primary text-xs h-8 inline-flex items-center gap-1"
                                >
                                  <Check className="w-3 h-3" aria-hidden />
                                  Save to Note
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
              <label className="font-semibold text-[var(--text-secondary)]">Calendar</label>
              <select
                value={promoteModal.entityId}
                onChange={(e) =>
                  setPromoteModal((m) => (m ? { ...m, entityId: e.target.value } : null))
                }
                className="w-full h-9 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
              >
                <option value="auto">Action Items (default)</option>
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

      <ActionContextDrawer
        item={activePreviewItem}
        fileContent={previewContent}
        loading={previewLoading}
        error={previewError}
        busy={activePreviewItem !== null && busyKey === activePreviewItem.item_key}
        suspendEscape={promoteModal !== null}
        onClose={closePreview}
        onOpenInVault={(fid) => router.push(`/?file=${fid}`)}
        onResolve={applyResolve}
        onSchedule={(it) => void openPromoteDialog(it)}
      />
    </div>
  );
}

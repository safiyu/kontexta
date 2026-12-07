"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowLeftRight,
  CalendarDays,
  CheckCircle2,
  Copy,
  ExternalLink,
  EyeOff,
  FileWarning,
  GitBranch,
  Info,
  Layers,
  Pencil,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { HygieneFileSummary, HygieneIssueKind, HygieneReport } from "kxta-core";
import { Dialog } from "@/components/ui/dialog";
import { AppRail } from "@/components/layout/app-rail";

type Tab = "duplicates" | "overlaps" | "stale";

interface CompareModalState {
  kind: "duplicate" | "overlap";
  itemKey: string;
  similarity: number;
  fileA: HygieneFileSummary;
  fileB: HygieneFileSummary;
  defaultKeep: "a" | "b";
}

interface LoadedFileDetail {
  id: number;
  title: string;
  path: string;
  content_class?: string | null;
  content: string;
  tags: string[];
}

function dupKey(idA: number, idB: number, itemKey?: string): string {
  return itemKey || `${Math.min(idA, idB)}:${Math.max(idA, idB)}`;
}

function overlapKey(noteId: number, dictId: number, itemKey?: string): string {
  return itemKey || `${noteId}:${dictId}`;
}

function staleKey(fileId: number, referencedPath: string, itemKey?: string): string {
  return itemKey || `${fileId}:${referencedPath}`;
}

function buildDefaultMergedText(
  keep: LoadedFileDetail | null,
  remove: LoadedFileDetail | null
): string {
  if (!keep) return "";
  if (!remove) return keep.content;
  return `${keep.content.trimEnd()}\n\n---\n\n## Merged from ${remove.title}\n\n${remove.content.trim()}\n`;
}

export function HygieneClient() {
  const router = useRouter();
  const [report, setReport] = useState<HygieneReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [includeJournal, setIncludeJournal] = useState(false);
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [tab, setTab] = useState<Tab>("duplicates");

  // Compare & Merge modal state
  const [compareModal, setCompareModal] = useState<CompareModalState | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [fileDetailA, setFileDetailA] = useState<LoadedFileDetail | null>(null);
  const [fileDetailB, setFileDetailB] = useState<LoadedFileDetail | null>(null);
  const [keepSide, setKeepSide] = useState<"a" | "b">("a");
  const [copyTags, setCopyTags] = useState(true);
  const [mergedText, setMergedText] = useState("");
  const [mergeMode, setMergeMode] = useState<"compare" | "merge">("compare");

  // Inline line edit state for Broken File Links
  const [editingLineKey, setEditingLineKey] = useState<string | null>(null);
  const [editingLineText, setEditingLineText] = useState("");
  const [editingLineLoading, setEditingLineLoading] = useState(false);

  const includeJournalRef = useRef(includeJournal);
  includeJournalRef.current = includeJournal;
  const includeDismissedRef = useRef(includeDismissed);
  includeDismissedRef.current = includeDismissed;
  const reportAbortRef = useRef<AbortController | null>(null);
  const compareAbortRef = useRef<AbortController | null>(null);
  const editLineAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      compareAbortRef.current?.abort();
      editLineAbortRef.current?.abort();
    };
  }, []);

  const closeCompareModal = useCallback(() => {
    compareAbortRef.current?.abort();
    compareAbortRef.current = null;
    setCompareLoading(false);
    setCompareModal(null);
  }, []);

  const fetchReport = useCallback(async (withJournal: boolean, withDismissed: boolean) => {
    reportAbortRef.current?.abort();
    const controller = new AbortController();
    reportAbortRef.current = controller;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (withJournal) params.set("include_journal", "1");
      if (withDismissed) params.set("include_dismissed", "1");
      const qs = params.toString();
      const url = qs ? `/api/hygiene?${qs}` : "/api/hygiene";
      const res = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as HygieneReport;
      if (reportAbortRef.current === controller && !controller.signal.aborted) {
        setReport(data);
      }
    } catch (e: any) {
      if (e?.name === "AbortError" || controller.signal.aborted) return;
      toast.error(`Failed to analyze knowledge hygiene: ${e?.message ?? "Error"}`);
    } finally {
      if (reportAbortRef.current === controller && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchReport(includeJournal, includeDismissed);
    return () => {
      reportAbortRef.current?.abort();
    };
  }, [fetchReport, includeJournal, includeDismissed]);

  const callResolveApi = async (
    payload: Record<string, unknown>,
    successMsg: string
  ): Promise<boolean> => {
    if (resolving) return false;
    setResolving(true);
    try {
      const res = await fetch("/api/hygiene/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.error ?? `HTTP ${res.status}`);
        return false;
      }
      toast.success(successMsg);
      await fetchReport(includeJournalRef.current, includeDismissedRef.current);
      return true;
    } catch (e: any) {
      toast.error(`Action failed: ${e?.message ?? "Network error"}`);
      return false;
    } finally {
      setResolving(false);
    }
  };

  const handleBuildEmbeddings = async () => {
    if (building) return;
    setBuilding(true);
    try {
      const res = await fetch("/api/hygiene", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.error ?? `HTTP ${res.status}`);
        return;
      }
      if (body.model_available === false) {
        toast.error("Similarity model unavailable right now; scanned file sections only.");
      } else {
        toast.success(
          `Indexed ${body.chunked_files ?? 0} note(s), processed ${body.embedded_chunks ?? 0} section(s)` +
            (body.pending_chunks ? ` (${body.pending_chunks} remaining)` : "")
        );
      }
      await fetchReport(includeJournalRef.current, includeDismissedRef.current);
    } catch (e: any) {
      toast.error(`Failed to index notes: ${e?.message ?? "Network error"}`);
    } finally {
      setBuilding(false);
    }
  };

  const openCompareModal = async (cfg: CompareModalState) => {
    compareAbortRef.current?.abort();
    const controller = new AbortController();
    compareAbortRef.current = controller;

    setCompareModal(cfg);
    setKeepSide(cfg.defaultKeep);
    setCopyTags(true);
    setMergeMode("compare");
    setFileDetailA(null);
    setFileDetailB(null);
    setMergedText("");
    setCompareLoading(true);
    try {
      const [resA, resB] = await Promise.all([
        fetch(`/api/files/${cfg.fileA.id}`, { cache: "no-store", signal: controller.signal }),
        fetch(`/api/files/${cfg.fileB.id}`, { cache: "no-store", signal: controller.signal }),
      ]);
      if (!resA.ok || !resB.ok) {
        throw new Error("Could not load file contents");
      }
      const [a, b] = (await Promise.all([resA.json(), resB.json()])) as [
        LoadedFileDetail,
        LoadedFileDetail,
      ];
      if (compareAbortRef.current !== controller || controller.signal.aborted) return;
      setFileDetailA(a);
      setFileDetailB(b);
      const keep = cfg.defaultKeep === "a" ? a : b;
      const remove = cfg.defaultKeep === "a" ? b : a;
      setMergedText(buildDefaultMergedText(keep, remove));
    } catch (e: any) {
      if (e?.name === "AbortError" || controller.signal.aborted) return;
      toast.error(e?.message ?? "Failed to load files for comparison");
      if (compareAbortRef.current === controller) setCompareModal(null);
    } finally {
      if (compareAbortRef.current === controller && !controller.signal.aborted) {
        setCompareLoading(false);
      }
    }
  };

  const openEditLine = async (
    key: string,
    fileId: number,
    lineNum: number,
    fallbackText: string
  ) => {
    editLineAbortRef.current?.abort();
    const controller = new AbortController();
    editLineAbortRef.current = controller;

    setEditingLineKey(key);
    setEditingLineText(fallbackText);
    setEditingLineLoading(true);
    try {
      const res = await fetch(`/api/files/${fileId}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = await res.json();
      if (editLineAbortRef.current !== controller || controller.signal.aborted) return;
      if (typeof data?.content === "string") {
        const lines = data.content.replace(/\r\n/g, "\n").split("\n");
        const rawLine = lines[lineNum - 1];
        if (typeof rawLine === "string") {
          setEditingLineText(rawLine);
        }
      }
    } catch {
      // Keep fallback text
    } finally {
      if (editLineAbortRef.current === controller && !controller.signal.aborted) {
        setEditingLineLoading(false);
      }
    }
  };

  const handleSwapSurvivor = (nextSide: "a" | "b") => {
    setKeepSide(nextSide);
    const keep = nextSide === "a" ? fileDetailA : fileDetailB;
    const remove = nextSide === "a" ? fileDetailB : fileDetailA;
    setMergedText(buildDefaultMergedText(keep, remove));
  };

  const copyText = async (prompt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success(label);
    } catch {
      toast.error("Clipboard unavailable in this browser context");
    }
  };

  const copyPairPrompt = (
    kind: "duplicate" | "overlap",
    fileA: HygieneFileSummary,
    fileB: HygieneFileSummary
  ) => {
    const prompt =
      kind === "overlap"
        ? `Review Kontexta note #${fileA.id} ("${fileA.title}", ${fileA.path}) and dictionary #${fileB.id} ("${fileB.title}", ${fileB.path}). Read both via files_read, synthesize any missing facts from the note into the dictionary via files_update, migrate unique tags via tags_add, and delete the redundant note via files_delete.`
        : `Review duplicate Kontexta files #${fileA.id} ("${fileA.title}", ${fileA.path}) and #${fileB.id} ("${fileB.title}", ${fileB.path}). Read both via files_read, merge unique details into the primary file via files_update, preserve tags via tags_add, and delete the duplicate via files_delete.`;
    void copyText(prompt, "Copied AI prompt to clipboard");
  };

  const copyStalePrompt = (
    fileId: number,
    title: string,
    line: number,
    referencedPath: string,
    projectName: string,
    suggestions: string[],
    projectBranch?: string | null
  ) => {
    const sugHint =
      suggestions.length > 0
        ? ` Candidate live paths in ${projectName}: ${suggestions.join(", ")}.`
        : "";
    const branchNote = projectBranch ? ` (checked active branch: ${projectBranch})` : "";
    const prompt = `Inspect Kontexta file #${fileId} ("${title}") around line ${line}, where "${referencedPath}" appears missing in project "${projectName}"${branchNote}.${sugHint} Note: this check inspects the currently checked-out working tree, which may diverge from main — verify across git branches before updating file #${fileId} via files_update or removing the reference.`;
    void copyText(prompt, "Copied AI prompt to clipboard");
  };

  const copyTabAgentPrompt = () => {
    if (!report) return;
    if (tab === "duplicates") {
      if (report.duplicates.length === 0) {
        toast.error("No duplicate notes in current view");
        return;
      }
      const list = report.duplicates
        .slice(0, 15)
        .map(
          (d) =>
            `- #${d.file_a.id} "${d.file_a.title}" <-> #${d.file_b.id} "${d.file_b.title}" (${Math.round(d.similarity * 100)}%)`
        )
        .join("\n");
      void copyText(
        `Deduplicate these Kontexta files using files_read, files_update, tags_add, and files_delete (ask before deleting if anything looks distinct):\n${list}`,
        "Copied duplicates AI prompt"
      );
      return;
    }
    if (tab === "overlaps") {
      if (report.dictionary_overlaps.length === 0) {
        toast.error("No Dictionary overlaps in current view");
        return;
      }
      const list = report.dictionary_overlaps
        .slice(0, 15)
        .map(
          (o) =>
            `- Note #${o.note.id} "${o.note.title}" -> Dictionary #${o.dictionary.id} "${o.dictionary.title}" (${Math.round(o.similarity * 100)}%)`
        )
        .join("\n");
      void copyText(
        `Consolidate these overlapping Kontexta notes into their authoritative dictionary files via files_read, files_update, tags_add, and files_delete:\n${list}`,
        "Copied overlaps AI prompt"
      );
      return;
    }
    if (report.stale_references.length === 0) {
      toast.error("No broken file links in current view");
      return;
    }
    const list = report.stale_references
      .slice(0, 15)
      .map(
        (s) =>
          `- File #${s.file_id} ("${s.file_title}", L${s.line}): "${s.referenced_path}" in ${s.project_name}${s.project_branch ? ` [${s.project_branch}]` : ""}${s.suggestions?.length ? ` (candidates: ${s.suggestions.join(", ")})` : ""}`
      )
      .join("\n");
    void copyText(
      `Verify and fix these potentially stale project file references across Kontexta files using files_read and files_update (note: checks ran against each project's currently checked-out working tree / active branch, which may diverge from main):\n${list}`,
      "Copied broken-links AI prompt"
    );
  };

  const handleDismiss = async (kind: HygieneIssueKind, itemKey: string, dismissed?: boolean) => {
    await callResolveApi(
      { action: dismissed ? "undismiss" : "dismiss", kind, item_key: itemKey },
      dismissed ? "Finding restored" : "Ignored — hidden without touching your notes"
    );
  };

  const stats = report?.embedding_stats;
  const coveragePct =
    stats && stats.total_chunks > 0
      ? Math.round((stats.embedded_chunks / stats.total_chunks) * 100)
      : 0;
  const indexComplete = Boolean(stats && stats.total_chunks > 0 && coveragePct === 100);

  // Count how many broken links share each missing path (for "All (N)")
  const stalePathCounts = new Map<string, number>();
  for (const sr of report?.stale_references ?? []) {
    stalePathCounts.set(sr.referenced_path, (stalePathCounts.get(sr.referenced_path) ?? 0) + 1);
  }

  const survivorDetail = keepSide === "a" ? fileDetailA : fileDetailB;
  const redundantDetail = keepSide === "a" ? fileDetailB : fileDetailA;

  const dupCount = report?.summary.duplicates_count ?? 0;
  const overlapCount = report?.summary.dictionary_overlaps_count ?? 0;
  const staleCount = report?.summary.stale_references_count ?? 0;

  const tabs: Array<{ id: Tab; label: string; count: number; title: string }> = [
    {
      id: "duplicates",
      label: "Duplicate Notes",
      count: dupCount,
      title: "Notes that cover the same topic and can be merged",
    },
    {
      id: "overlaps",
      label: "Overlaps with Dictionary",
      count: overlapCount,
      title: "Regular notes whose content belongs in an authoritative Dictionary file",
    },
    {
      id: "stale",
      label: "Broken File Links",
      count: staleCount,
      title: "References to project file paths that appear moved or deleted",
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
            <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            <span>Knowledge Hygiene</span>
          </div>
          {stats && (
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)]">
              {stats.total_files} note{stats.total_files === 1 ? "" : "s"} checked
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
            title="Also check daily journal notes"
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
            onClick={() => setIncludeDismissed((v) => !v)}
            aria-pressed={includeDismissed}
            title="Show items you chose to ignore"
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${
              includeDismissed
                ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]"
                : "btn-outline"
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" aria-hidden />
            Show Ignored{report?.summary.dismissed_count ? ` (${report.summary.dismissed_count})` : ""}
          </button>
          <button
            type="button"
            onClick={copyTabAgentPrompt}
            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
            title="Copy an AI cleanup prompt for everything in this tab"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden />
            Copy AI Prompt
          </button>
          <button
            type="button"
            onClick={handleBuildEmbeddings}
            disabled={building}
            className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1.5"
            title="Index note contents locally so duplicate and overlap checks can compare meanings"
          >
            <Layers className="w-3.5 h-3.5" aria-hidden />
            {building ? "Indexing Notes…" : indexComplete ? "Re-index Notes" : "Index Notes"}
          </button>
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        <AppRail />

        <div className="flex-1 overflow-y-auto">
          <main className="max-w-5xl w-full mx-auto p-6 space-y-5">
            {/* Plain-English intro */}
            <div className="space-y-1">
              <h1 className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
                Knowledge Hygiene
              </h1>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                Keeps your notes tidy by spotting duplicate notes, notes that overlap with your Dictionary, and broken links to moved project files. Nothing is changed or deleted until you approve.
              </p>
            </div>

            {/* Collapsible 3-column guide */}
            {showGuide && (
              <section
                aria-label="How Knowledge Hygiene works"
                className="p-4 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-secondary)]/70 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs"
              >
                <div className="space-y-1">
                  <div className="font-bold text-[var(--accent)]">Duplicate Notes</div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Finds notes covering very similar content so you can compare them side-by-side and merge them into one.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-bold text-sky-400">Overlaps with Dictionary</div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Spots loose working notes that repeat facts already kept in your authoritative Dictionary files.
                  </p>
                </div>
                <div className="space-y-1">
                  <div className="font-bold text-[var(--text-primary)]">Broken File Links</div>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Catches links inside notes pointing to project files that were moved or deleted, with 1-click path fixes.
                  </p>
                </div>
              </section>
            )}

            {/* Compact Similarity Index health bar */}
            {stats && (
              <div className="px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3 flex-1 min-w-[220px]">
                  {indexComplete ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden />
                  ) : (
                    <Layers className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden />
                  )}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {indexComplete
                          ? "Similarity index up to date"
                          : "Similarity index"}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                        {coveragePct}% · {stats.embedded_chunks} of {stats.total_chunks} section{stats.total_chunks === 1 ? "" : "s"} indexed across {stats.total_files} note{stats.total_files === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--bg-tertiary)] overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          indexComplete ? "bg-emerald-500" : "bg-[var(--accent)]"
                        }`}
                        style={{ width: `${coveragePct}%` }}
                      />
                    </div>
                  </div>
                </div>
                {!indexComplete && (stats.embedded_chunks > 0 || tab === "stale") && (
                  <button
                    type="button"
                    onClick={handleBuildEmbeddings}
                    disabled={building}
                    className="btn btn-sm btn-primary text-xs shrink-0"
                  >
                    {building ? "Indexing Notes…" : "Index Now"}
                  </button>
                )}
              </div>
            )}

            {/* Unified 3-tab bar */}
            <div
              role="tablist"
              aria-label="Hygiene checks"
              className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50"
            >
              {tabs.map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={t.title}
                    onClick={() => setTab(t.id)}
                    className={`flex-1 min-w-[150px] px-3 py-2 rounded-lg text-xs font-semibold transition-all inline-flex items-center justify-center gap-2 ${
                      active
                        ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-sm border border-[var(--border-strong)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]/40 border border-transparent"
                    }`}
                  >
                    <span>{t.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[11px] font-mono ${
                        t.count > 0
                          ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                          : "bg-emerald-500/10 text-emerald-500"
                      }`}
                    >
                      {t.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {loading ? (
              <div className="py-16 text-center text-sm text-[var(--text-secondary)]">
                Checking your notes for duplicates, overlaps, and broken links…
              </div>
            ) : tab === "duplicates" ? (
              report?.duplicates.length ? (
                <div className="space-y-3">
                  {report.duplicates.map((pair, idx) => {
                    const key = dupKey(pair.file_a.id, pair.file_b.id, pair.item_key);
                    return (
                      <div
                        key={`${key}-${idx}`}
                        className={`p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 flex flex-col gap-3 ${pair.dismissed ? "opacity-65" : ""}`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-[var(--accent-soft)] border border-[var(--border-strong)] text-[var(--accent)] text-xs font-bold">
                                {Math.round(pair.similarity * 100)}% similar
                              </span>
                              {pair.dismissed && (
                                <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] text-[10px] uppercase">
                                  Ignored
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                              <button
                                type="button"
                                onClick={() => router.push(`/?file=${pair.file_a.id}`)}
                                title={`Open note in Vault (#${pair.file_a.id})`}
                                className="inline-flex items-center gap-1 hover:text-[var(--accent)] transition-colors text-left"
                              >
                                <span>{pair.file_a.title} (#{pair.file_a.id})</span>
                                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" aria-hidden />
                              </button>
                              <span className="text-[var(--text-tertiary)]">↔</span>
                              <button
                                type="button"
                                onClick={() => router.push(`/?file=${pair.file_b.id}`)}
                                title={`Open note in Vault (#${pair.file_b.id})`}
                                className="inline-flex items-center gap-1 hover:text-[var(--accent)] transition-colors text-left"
                              >
                                <span>{pair.file_b.title} (#{pair.file_b.id})</span>
                                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" aria-hidden />
                              </button>
                            </div>
                            <div className="text-xs text-[var(--text-secondary)] truncate">
                              {pair.file_a.path} · {pair.file_b.path}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void openCompareModal({
                                  kind: "duplicate",
                                  itemKey: key,
                                  similarity: pair.similarity,
                                  fileA: pair.file_a,
                                  fileB: pair.file_b,
                                  defaultKeep: "a",
                                })
                              }
                              className="btn btn-sm btn-primary inline-flex items-center gap-1"
                            >
                              <ArrowLeftRight className="w-3 h-3" aria-hidden />
                              Compare &amp; Merge
                            </button>
                            <button
                              type="button"
                              onClick={() => copyPairPrompt("duplicate", pair.file_a, pair.file_b)}
                              className="btn btn-sm btn-outline inline-flex items-center gap-1"
                              title="Copy an AI prompt to review and merge these notes"
                            >
                              <Copy className="w-3 h-3" aria-hidden />
                              AI Prompt
                            </button>
                            <button
                              type="button"
                              disabled={resolving}
                              onClick={() => void handleDismiss("duplicate", key, pair.dismissed)}
                              className="btn btn-sm btn-outline inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              title={pair.dismissed ? "Restore pair to hygiene list" : "Hide this pair without editing your notes"}
                            >
                              {pair.dismissed ? (
                                <RotateCcw className="w-3 h-3" aria-hidden />
                              ) : (
                                <EyeOff className="w-3 h-3" aria-hidden />
                              )}
                              {pair.dismissed ? "Restore" : "Ignore"}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : stats && stats.embedded_chunks === 0 ? (
                <div className="p-6 sm:p-8 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 text-center space-y-3">
                  <Layers className="w-8 h-8 text-[var(--accent)] mx-auto" aria-hidden />
                  <div className="space-y-1 max-w-md mx-auto">
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      Notes haven&apos;t been indexed for similarity yet
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Run a quick local scan so Kontexta can compare note meanings and spot duplicates or overlaps.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleBuildEmbeddings}
                    disabled={building}
                    className="btn btn-sm btn-primary inline-flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" aria-hidden />
                    {building ? "Indexing Notes…" : "Scan & Index Notes"}
                  </button>
                </div>
              ) : (
                <div className="py-14 flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 text-[var(--text-secondary)]">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500" aria-hidden />
                  <div className="text-sm font-semibold text-[var(--text-primary)]">No duplicate notes found</div>
                  <p className="text-xs">Your notes look distinct with no near-duplicates to merge.</p>
                </div>
              )
            ) : tab === "overlaps" ? (
              report?.dictionary_overlaps.length ? (
                <div className="space-y-3">
                  {report.dictionary_overlaps.map((o, idx) => {
                    const key = overlapKey(o.note.id, o.dictionary.id, o.item_key);
                    return (
                      <div
                        key={`${key}-${idx}`}
                        className={`p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 flex flex-col gap-3 ${o.dismissed ? "opacity-65" : ""}`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30 text-xs font-bold">
                                {Math.round(o.similarity * 100)}% overlap
                              </span>
                              {o.dismissed && (
                                <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] text-[10px] uppercase">
                                  Ignored
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                              <button
                                type="button"
                                onClick={() => router.push(`/?file=${o.note.id}`)}
                                title={`Open note in Vault (#${o.note.id})`}
                                className="inline-flex items-center gap-1 hover:text-[var(--accent)] transition-colors text-left"
                              >
                                <span>Note: {o.note.title} (#{o.note.id})</span>
                                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" aria-hidden />
                              </button>
                              <span className="text-[var(--text-tertiary)]">↔</span>
                              <button
                                type="button"
                                onClick={() => router.push(`/?file=${o.dictionary.id}`)}
                                title={`Open dictionary file in Vault (#${o.dictionary.id})`}
                                className="inline-flex items-center gap-1 hover:text-[var(--accent)] transition-colors text-left"
                              >
                                <span>Dictionary: {o.dictionary.title} (#{o.dictionary.id})</span>
                                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" aria-hidden />
                              </button>
                            </div>
                            <div className="text-xs text-[var(--text-secondary)] truncate">
                              {o.note.path} · {o.dictionary.path}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void openCompareModal({
                                  kind: "overlap",
                                  itemKey: key,
                                  similarity: o.similarity,
                                  fileA: o.note,
                                  fileB: o.dictionary,
                                  defaultKeep: "b",
                                })
                              }
                              className="btn btn-sm btn-primary inline-flex items-center gap-1"
                            >
                              <ArrowLeftRight className="w-3 h-3" aria-hidden />
                              Compare &amp; Merge
                            </button>
                            <button
                              type="button"
                              onClick={() => copyPairPrompt("overlap", o.note, o.dictionary)}
                              className="btn btn-sm btn-outline inline-flex items-center gap-1"
                              title="Copy an AI prompt to fold this note into the Dictionary"
                            >
                              <Copy className="w-3 h-3" aria-hidden />
                              AI Prompt
                            </button>
                            <button
                              type="button"
                              disabled={resolving}
                              onClick={() => void handleDismiss("overlap", key, o.dismissed)}
                              className="btn btn-sm btn-outline inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              title={o.dismissed ? "Restore pair to hygiene list" : "Hide this pair without editing your notes"}
                            >
                              {o.dismissed ? (
                                <RotateCcw className="w-3 h-3" aria-hidden />
                              ) : (
                                <EyeOff className="w-3 h-3" aria-hidden />
                              )}
                              {o.dismissed ? "Restore" : "Ignore"}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : stats && stats.embedded_chunks === 0 ? (
                <div className="p-6 sm:p-8 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 text-center space-y-3">
                  <Layers className="w-8 h-8 text-[var(--accent)] mx-auto" aria-hidden />
                  <div className="space-y-1 max-w-md mx-auto">
                    <h2 className="text-sm font-bold text-[var(--text-primary)]">
                      Notes haven&apos;t been indexed for similarity yet
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Run a quick local scan so Kontexta can detect notes that overlap with your Dictionary files.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleBuildEmbeddings}
                    disabled={building}
                    className="btn btn-sm btn-primary inline-flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" aria-hidden />
                    {building ? "Indexing Notes…" : "Scan & Index Notes"}
                  </button>
                </div>
              ) : (
                <div className="py-14 flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 text-[var(--text-secondary)]">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500" aria-hidden />
                  <div className="text-sm font-semibold text-[var(--text-primary)]">No Dictionary overlaps found</div>
                  <p className="text-xs">No working notes overlap with your Dictionary entries.</p>
                </div>
              )
            ) : (
              <div className="space-y-4">
                <div
                  role="note"
                  className="p-3.5 rounded-xl border border-amber-accent/30 bg-amber-accent/5 flex items-start gap-2.5 text-xs text-[var(--text-secondary)]"
                >
                  <Info className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden />
                  <div className="space-y-1.5 min-w-0">
                    <p className="text-[var(--text-primary)] leading-relaxed">
                      {report?.stale_references_disclaimer ??
                        "Links are checked against each project's currently checked-out working tree / active git branch, which may differ from main or other branches."}
                    </p>
                    {report?.checked_projects && report.checked_projects.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                          Checked projects:
                        </span>
                        {report.checked_projects.map((cp) => (
                          <span
                            key={cp.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] font-mono text-[11px] text-[var(--text-primary)]"
                          >
                            <GitBranch className="w-3 h-3 text-[var(--accent)]" aria-hidden />
                            {cp.name}
                            {cp.branch ? ` (${cp.branch})` : ""}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {report?.stale_references.length ? (
                  <div className="space-y-3">
                    {report.stale_references.map((sr, idx) => {
                      const key = staleKey(sr.file_id, sr.referenced_path, sr.item_key);
                      const suggestions = sr.suggestions ?? [];
                      const docOccurrenceCount = stalePathCounts.get(sr.referenced_path) ?? 1;
                      const isEditing = editingLineKey === key;

                      return (
                        <div
                          key={`${key}-${idx}`}
                          className={`p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 space-y-3 ${sr.dismissed ? "opacity-65" : ""}`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div className="space-y-1.5 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <FileWarning className="w-4 h-4 text-amber-accent shrink-0" aria-hidden />
                                <button
                                  type="button"
                                  onClick={() => router.push(`/?file=${sr.file_id}`)}
                                  title={`Open note in Vault (#${sr.file_id})`}
                                  className="text-sm font-semibold inline-flex items-center gap-1 hover:text-[var(--accent)] transition-colors truncate"
                                >
                                  <span>{sr.file_title} · line {sr.line}</span>
                                  <ExternalLink className="w-3 h-3 opacity-60 shrink-0" aria-hidden />
                                </button>
                                {sr.dismissed && (
                                  <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] text-[10px] uppercase">
                                    Ignored
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[var(--text-secondary)]">
                                Missing path <code className="text-[var(--accent)]">{sr.referenced_path}</code> in project{" "}
                                <strong>{sr.project_name}</strong>
                                {sr.project_branch ? (
                                  <span className="ml-1.5 font-mono text-[11px] text-[var(--text-tertiary)]">
                                    (branch: {sr.project_branch})
                                  </span>
                                ) : null}
                              </div>
                              {sr.line_context && (
                                <pre className="text-xs font-mono bg-[var(--bg-primary)] border border-[var(--border)] rounded px-2.5 py-1.5 overflow-x-auto text-[var(--text-secondary)]">
                                  {sr.line_context}
                                </pre>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    editLineAbortRef.current?.abort();
                                    setEditingLineKey(null);
                                    setEditingLineLoading(false);
                                  } else {
                                    void openEditLine(
                                      key,
                                      sr.file_id,
                                      sr.line,
                                      sr.line_context || sr.referenced_path
                                    );
                                  }
                                }}
                                className="btn btn-sm btn-outline inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3" aria-hidden />
                                Edit Line
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  copyStalePrompt(
                                    sr.file_id,
                                    sr.file_title,
                                    sr.line,
                                    sr.referenced_path,
                                    sr.project_name,
                                    suggestions,
                                    sr.project_branch
                                  )
                                }
                                className="btn btn-sm btn-outline inline-flex items-center gap-1"
                                title="Copy an AI prompt to verify this broken link"
                              >
                                <Copy className="w-3 h-3" aria-hidden />
                                AI Prompt
                              </button>
                              <button
                                type="button"
                                disabled={resolving}
                                onClick={() => void handleDismiss("stale", key, sr.dismissed)}
                                className="btn btn-sm btn-outline inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                title={sr.dismissed ? "Restore link warning" : "Ignore without editing your note"}
                              >
                                {sr.dismissed ? (
                                  <RotateCcw className="w-3 h-3" aria-hidden />
                                ) : (
                                  <EyeOff className="w-3 h-3" aria-hidden />
                                )}
                                {sr.dismissed ? "Restore" : "Ignore"}
                              </button>
                            </div>
                          </div>

                          {suggestions.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border)]/60">
                              <span className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                                Suggested moves:
                              </span>
                              {suggestions.map((sug) => (
                                <div key={sug} className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={resolving}
                                    onClick={() =>
                                      void callResolveApi(
                                        {
                                          action: "replace_ref",
                                          file_id: sr.file_id,
                                          old_path: sr.referenced_path,
                                          new_path: sug,
                                        },
                                        `Replaced ${sr.referenced_path} → ${sug}`
                                      )
                                    }
                                    className="btn btn-sm btn-primary text-xs"
                                  >
                                    Replace → {sug}
                                  </button>
                                  {docOccurrenceCount > 1 && (
                                    <button
                                      type="button"
                                      disabled={resolving}
                                      onClick={() =>
                                        void callResolveApi(
                                          {
                                            action: "replace_ref",
                                            file_id: sr.file_id,
                                            old_path: sr.referenced_path,
                                            new_path: sug,
                                            apply_to_all: true,
                                            include_journal: includeJournalRef.current,
                                          },
                                          `Replaced ${sr.referenced_path} → ${sug} across matching notes`
                                        )
                                      }
                                      className="btn btn-sm btn-outline text-xs"
                                      title={`Replace across all ${docOccurrenceCount} matching findings`}
                                    >
                                      All ({docOccurrenceCount})
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {isEditing && (
                            <div className="pt-2 border-t border-[var(--border)]/60 space-y-2">
                              <input
                                type="text"
                                value={editingLineText}
                                onChange={(e) => setEditingLineText(e.target.value)}
                                aria-label={`Edit line ${sr.line} of ${sr.file_title}`}
                                className="w-full rounded-md border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={resolving || editingLineLoading}
                                  onClick={async () => {
                                    const ok = await callResolveApi(
                                      {
                                        action: "edit_ref_line",
                                        file_id: sr.file_id,
                                        line: sr.line,
                                        line_action: "replace_line",
                                        new_line: editingLineText,
                                      },
                                      `Updated line ${sr.line} in #${sr.file_id}`
                                    );
                                    if (ok) {
                                      editLineAbortRef.current?.abort();
                                      setEditingLineKey(null);
                                    }
                                  }}
                                  className="btn btn-sm btn-primary text-xs"
                                >
                                  {editingLineLoading ? "Loading…" : "Save Line"}
                                </button>
                                <button
                                  type="button"
                                  disabled={resolving}
                                  onClick={async () => {
                                    const ok = await callResolveApi(
                                      {
                                        action: "edit_ref_line",
                                        file_id: sr.file_id,
                                        line: sr.line,
                                        line_action: "remove_line",
                                      },
                                      `Removed line ${sr.line} from #${sr.file_id}`
                                    );
                                    if (ok) {
                                      editLineAbortRef.current?.abort();
                                      setEditingLineKey(null);
                                    }
                                  }}
                                  className="btn btn-sm btn-outline text-xs text-[var(--danger)] inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden />
                                  Remove Line
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    editLineAbortRef.current?.abort();
                                    setEditingLineKey(null);
                                    setEditingLineLoading(false);
                                  }}
                                  className="btn btn-sm btn-outline text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-14 flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg-secondary)]/30 text-[var(--text-secondary)]">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500" aria-hidden />
                    <div className="text-sm font-semibold text-[var(--text-primary)]">All file links look valid</div>
                    <p className="text-xs">No missing or moved project file links were detected.</p>
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      <Dialog
        open={compareModal !== null}
        onClose={closeCompareModal}
        title={
          compareModal
            ? `Compare & Merge (${Math.round(compareModal.similarity * 100)}% match)`
            : "Compare & Merge"
        }
        description={
          compareModal?.kind === "overlap"
            ? "Fold note details into your authoritative Dictionary file or remove the duplicate note. A revision backup is saved automatically."
            : "Compare both notes side-by-side, merge or keep the preferred one (copying unique tags), and delete the duplicate."
        }
        widthClass="max-w-4xl"
      >
        {compareLoading ? (
          <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
            Loading notes…
          </div>
        ) : compareModal && fileDetailA && fileDetailB ? (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMergeMode("compare")}
                  className={`btn btn-sm ${mergeMode === "compare" ? "border-[var(--accent)] text-[var(--accent)]" : "btn-outline"}`}
                >
                  Side-by-Side
                </button>
                <button
                  type="button"
                  onClick={() => setMergeMode("merge")}
                  className={`btn btn-sm ${mergeMode === "merge" ? "border-[var(--accent)] text-[var(--accent)]" : "btn-outline"}`}
                >
                  Merge Preview
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={copyTags}
                    onChange={(e) => setCopyTags(e.target.checked)}
                  />
                  Copy unique tags to kept note
                </label>
                <button
                  type="button"
                  onClick={() => handleSwapSurvivor(keepSide === "a" ? "b" : "a")}
                  className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
                >
                  <ArrowLeftRight className="w-3 h-3" aria-hidden />
                  Keep #{redundantDetail?.id} instead
                </button>
              </div>
            </div>

            {mergeMode === "compare" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  { side: "a" as const, detail: fileDetailA },
                  { side: "b" as const, detail: fileDetailB },
                ].map(({ side, detail }) => {
                  const isSurvivor = keepSide === side;
                  return (
                    <div
                      key={detail.id}
                      className={`rounded-lg border p-3 space-y-2 ${isSurvivor ? "border-[var(--accent)] bg-[var(--bg-secondary)]" : "border-[var(--border)] bg-[var(--bg-secondary)]/50"}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">
                          #{detail.id} {detail.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${isSurvivor ? "bg-amber-accent/15 text-[var(--accent)]" : "bg-red-500/15 text-red-400"}`}
                        >
                          {isSurvivor ? "Keep" : "Will Delete"}
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] truncate">
                        {detail.path}
                        {detail.content_class ? ` · ${detail.content_class}` : ""}
                      </div>
                      {detail.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {detail.tags.map((t) => (
                            <span
                              key={t}
                              className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-tertiary)] border border-[var(--border)]"
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      <pre className="max-h-64 overflow-auto rounded border border-[var(--border)] bg-[var(--bg-primary)] p-2.5 text-xs whitespace-pre-wrap font-mono">
                        {detail.content}
                      </pre>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs text-[var(--text-secondary)]">
                  Merged note will be saved to <strong>#{survivorDetail?.id} {survivorDetail?.title}</strong> (and{" "}
                  <strong>#{redundantDetail?.id} {redundantDetail?.title}</strong> will be deleted):
                </div>
                <textarea
                  value={mergedText}
                  onChange={(e) => setMergedText(e.target.value)}
                  rows={14}
                  aria-label="Merged note content"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-3 font-mono text-xs text-[var(--text-primary)]"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    copyPairPrompt(compareModal.kind, compareModal.fileA, compareModal.fileB)
                  }
                  className="btn btn-sm btn-outline inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" aria-hidden />
                  Copy AI Prompt
                </button>
                <button
                  type="button"
                  disabled={resolving}
                  onClick={async () => {
                    const ok = await callResolveApi(
                      { action: "dismiss", kind: compareModal.kind, item_key: compareModal.itemKey },
                      "Pair ignored"
                    );
                    if (ok) closeCompareModal();
                  }}
                  className="btn btn-sm btn-outline inline-flex items-center gap-1"
                >
                  <EyeOff className="w-3 h-3" aria-hidden />
                  Ignore Pair
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resolving}
                  onClick={async () => {
                    if (!survivorDetail || !redundantDetail) return;
                    const ok = await callResolveApi(
                      {
                        action: "keep",
                        keep_id: survivorDetail.id,
                        remove_id: redundantDetail.id,
                        copy_tags: copyTags,
                      },
                      `Kept #${survivorDetail.id} and removed #${redundantDetail.id}`
                    );
                    if (ok) closeCompareModal();
                  }}
                  className="btn btn-sm btn-outline"
                >
                  Keep #{survivorDetail?.id}, Delete #{redundantDetail?.id}
                </button>
                <button
                  type="button"
                  disabled={resolving}
                  onClick={async () => {
                    if (!survivorDetail || !redundantDetail) return;
                    const ok = await callResolveApi(
                      {
                        action: "merge",
                        keep_id: survivorDetail.id,
                        remove_id: redundantDetail.id,
                        merged_content: mergedText,
                        copy_tags: copyTags,
                      },
                      `Merged #${redundantDetail.id} into #${survivorDetail.id}`
                    );
                    if (ok) closeCompareModal();
                  }}
                  className="btn btn-sm btn-primary"
                >
                  Save Merged &amp; Delete #{redundantDetail?.id}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

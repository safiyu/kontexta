"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarPlus,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  HelpCircle,
  MessageSquarePlus,
  RotateCcw,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { HarvestedItem } from "kxta-core";
import { MarkdownViewer, slugifyHeading } from "@/components/content/markdown-viewer";

export type ActionResolveOperation = "complete" | "reopen" | "answer" | "dismiss" | "undismiss";

interface ActionContextDrawerProps {
  item: HarvestedItem | null;
  fileContent: string | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  suspendEscape?: boolean;
  onClose: () => void;
  onOpenInVault: (fileId: number) => void;
  onResolve: (
    item: HarvestedItem,
    operation: ActionResolveOperation,
    extra?: { answer?: string },
  ) => Promise<boolean>;
  onSchedule: (item: HarvestedItem) => void;
}

export function ActionContextDrawer({
  item,
  fileContent,
  loading,
  error,
  busy,
  suspendEscape = false,
  onClose,
  onOpenInVault,
  onResolve,
  onSchedule,
}: ActionContextDrawerProps) {
  const [viewMode, setViewMode] = useState<"note" | "source">("note");
  const [answering, setAnswering] = useState(false);
  const [answerText, setAnswerText] = useState("");
  const [copiedId, setCopiedId] = useState(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemIdentity = item ? `${item.file_id}:${item.line}` : null;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setViewMode("note");
    setAnswering(false);
    setAnswerText("");
    setCopiedId(false);
  }, [itemIdentity]);

  useEffect(() => {
    if (!item || suspendEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, suspendEscape, onClose]);

  useEffect(() => {
    if (!item || loading || fileContent === null) return;
    const container = bodyRef.current;
    if (!container) return;

    const rafId = requestAnimationFrame(() => {
      const scrollToTarget = (target: HTMLElement, block: "start" | "center") => {
        if (container.scrollHeight > container.clientHeight) {
          const offset = block === "start" ? 20 : Math.max(20, Math.round(container.clientHeight * 0.3));
          const top = Math.max(
            0,
            container.scrollTop + (target.getBoundingClientRect().top - container.getBoundingClientRect().top) - offset,
          );
          if (typeof container.scrollTo === "function") {
            container.scrollTo({ top, behavior: "smooth" });
          } else {
            container.scrollTop = top;
          }
          return;
        }
        target.scrollIntoView?.({ behavior: "smooth", block });
      };

      if (viewMode === "source") {
        const lineEl = container.querySelector<HTMLElement>(`[data-source-line="${item.line}"]`);
        if (lineEl) scrollToTarget(lineEl, "center");
        return;
      }

      if (item.section) {
        const sectionTrimmed = item.section.trim();
        const sectionSlug = slugifyHeading(sectionTrimmed);
        const sectionLower = sectionTrimmed.toLowerCase();
        const headingEls = Array.from(
          container.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]"),
        );
        const headingMatch = headingEls.find(
          (el) => el.id === sectionSlug || el.textContent?.trim().toLowerCase() === sectionLower,
        );
        if (headingMatch) {
          scrollToTarget(headingMatch, "start");
          return;
        }
      }

      const snippet = item.text.trim().slice(0, 48).toLowerCase();
      if (snippet) {
        const textMatch = Array.from(container.querySelectorAll<HTMLElement>("li, p")).find((el) =>
          el.textContent?.toLowerCase().includes(snippet),
        );
        if (textMatch) {
          scrollToTarget(textMatch, "center");
        }
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [item, fileContent, loading, viewMode]);

  if (!item) return null;

  const handleCopyFileId = async () => {
    const label = `#${item.file_id}`;
    try {
      await navigator.clipboard?.writeText(label);
      setCopiedId(true);
      toast.success(`Copied ${label}`);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(false), 1500);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const sourceLines = fileContent !== null ? fileContent.split(/\r?\n/) : [];

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Note context: ${item.file_title}`}
        className="w-full max-w-3xl h-full bg-[var(--bg-primary)] border-l border-[var(--border-strong)] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Drawer Header */}
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/80 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                {item.file_title}
              </h2>
              <button
                type="button"
                onClick={() => void handleCopyFileId()}
                title={`Copy #${item.file_id}`}
                aria-label={`Copy #${item.file_id}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--bg-primary)] font-mono text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--border-strong)] transition-colors"
              >
                <span>#{item.file_id}</span>
                {copiedId ? (
                  <Check className="w-3 h-3 text-emerald-500" aria-hidden />
                ) : (
                  <Copy className="w-3 h-3 opacity-60" aria-hidden />
                )}
              </button>
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] font-mono truncate">
              {item.file_path} · line {item.line}
              {item.section ? ` · ${item.section}` : ""}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenInVault(item.file_id)}
              className="btn btn-sm btn-outline text-xs inline-flex items-center gap-1"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden />
              Open in Vault
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close note preview"
              title="Close (Esc)"
              className="btn btn-icon-sm btn-outline"
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
          </div>
        </div>

        {/* Pinned Action Context Bar */}
        <div className="px-5 py-3 border-b border-[var(--border)] bg-[var(--accent-soft)]/35 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    item.kind === "question"
                      ? "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                      : "bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border-strong)]"
                  }`}
                >
                  {item.kind === "question" && <HelpCircle className="w-2.5 h-2.5" aria-hidden />}
                  {item.kind === "question" ? "Question" : "Task"}
                </span>

                {item.priority && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[var(--danger-soft)] text-[var(--danger)]">
                    {item.priority}
                  </span>
                )}

                {item.owners.map((owner) => (
                  <span
                    key={owner}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-secondary)]"
                  >
                    <User className="w-2.5 h-2.5" aria-hidden />@{owner}
                  </span>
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
              </div>

              <p
                className={`text-sm font-medium leading-snug break-words ${
                  item.status === "done" || item.dismissed
                    ? "line-through text-[var(--text-tertiary)]"
                    : "text-[var(--text-primary)]"
                }`}
              >
                {item.text}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busy || item.dismissed}
                onClick={() =>
                  void onResolve(item, item.status === "done" ? "reopen" : "complete")
                }
                className={`btn btn-sm text-[11px] h-7 px-2.5 inline-flex items-center gap-1 ${
                  item.status === "done" ? "btn-outline" : "btn-primary"
                }`}
              >
                {item.status === "done" ? (
                  <>
                    <Circle className="w-3 h-3" aria-hidden />
                    Reopen
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3 h-3" aria-hidden />
                    Mark Done
                  </>
                )}
              </button>

              {!item.dismissed && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setAnswering((v) => !v);
                    setAnswerText("");
                  }}
                  className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
                >
                  <MessageSquarePlus className="w-3 h-3" aria-hidden />
                  {item.kind === "question" ? "Answer" : "Resolve"}
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => onSchedule(item)}
                className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
              >
                <CalendarPlus className="w-3 h-3" aria-hidden />
                Schedule
              </button>

              {item.dismissed ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onResolve(item, "undismiss")}
                  className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden />
                  Restore
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onResolve(item, "dismiss")}
                  className="btn btn-sm btn-outline text-[11px] h-7 px-2 inline-flex items-center gap-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                >
                  <EyeOff className="w-3 h-3" aria-hidden />
                  Hide
                </button>
              )}
            </div>
          </div>

          {answering && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!answerText.trim()) return;
                void onResolve(item, "answer", { answer: answerText }).then((ok) => {
                  if (ok) {
                    setAnswering(false);
                    setAnswerText("");
                  }
                });
              }}
              className="flex flex-wrap items-center gap-2 pt-1"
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
                className="flex-1 min-w-[220px] h-8 px-2.5 text-xs rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={busy || !answerText.trim()}
                className="btn btn-sm btn-primary text-xs h-8 inline-flex items-center gap-1"
              >
                <Check className="w-3 h-3" aria-hidden />
                Save to Note
              </button>
              <button
                type="button"
                onClick={() => {
                  setAnswering(false);
                  setAnswerText("");
                }}
                className="btn btn-sm btn-outline text-xs h-8"
              >
                Cancel
              </button>
            </form>
          )}
        </div>

        {/* View Mode Bar */}
        <div className="px-5 py-2 border-b border-[var(--border)] bg-[var(--bg-secondary)]/30 flex items-center justify-between gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Note preview mode"
            className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "note"}
              onClick={() => setViewMode("note")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors ${
                viewMode === "note"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Eye className="w-3.5 h-3.5" aria-hidden />
              Note
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "source"}
              onClick={() => setViewMode("source")}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors ${
                viewMode === "source"
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" aria-hidden />
              Source · L{item.line}
            </button>
          </div>
          {item.project_name && (
            <span className="text-[11px] font-mono text-[var(--text-tertiary)] truncate">
              {item.project_name}
            </span>
          )}
        </div>

        {/* Scrollable Note / Source Body */}
        <div ref={bodyRef} className="flex-1 overflow-y-auto scrollbar-thin">
          {loading && fileContent === null ? (
            <div className="p-6 space-y-3">
              <div className="skeleton h-6 w-1/3" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-4 w-5/6" />
              <div className="skeleton h-4 w-4/6" />
            </div>
          ) : error ? (
            <div role="alert" className="p-6 flex items-start gap-2.5 text-sm text-[var(--danger)]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
              <span>{error}</span>
            </div>
          ) : fileContent !== null ? (
            viewMode === "note" ? (
              <MarkdownViewer content={fileContent} width="full" className="p-6" />
            ) : (
              <div className="py-3 font-mono text-xs leading-relaxed">
                {sourceLines.map((lineText, idx) => {
                  const lineNum = idx + 1;
                  const isTarget = lineNum === item.line;
                  return (
                    <div
                      key={lineNum}
                      data-source-line={lineNum}
                      className={`flex gap-3 px-4 py-0.5 ${
                        isTarget
                          ? "bg-[var(--accent-soft)] border-l-2 border-[var(--accent)] text-[var(--text-primary)] font-semibold"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      <span className="w-10 shrink-0 select-none text-right text-[var(--text-tertiary)]">
                        {lineNum}
                      </span>
                      <span className="whitespace-pre-wrap break-words flex-1 min-w-0">
                        {lineText || " "}
                      </span>
                    </div>
                  );
                })}
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}

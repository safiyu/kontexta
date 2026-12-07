"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Command, Copy, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog } from "@/components/ui/dialog";

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  onRun: () => void;
}

interface SearchDialogProps {
  open: boolean;
  onClose: () => void;
  onSelectFile: (result: SearchResult) => void;
  includeJournal?: boolean;
  commands?: PaletteCommand[];
  recentFiles?: SearchResult[];
}

export interface SearchResult {
  id: number;
  gid?: string | null;
  title: string;
  storage_type: string;
  path: string;
  project_id: number | null;
  content_class?: string | null;
  match_excerpt?: string | null;
  title_highlight?: string | null;
  match_source?: "hybrid" | "bm25" | "vector";
  best_chunk?: {
    heading?: string;
    heading_path?: string;
    line_start?: number;
    line_end?: number;
  };
}

const FILTER_CHIPS = [
  { prefix: "#", label: "#42", desc: "by ID" },
  { prefix: "tag:", label: "tag:name", desc: "filter tag" },
  { prefix: "kind:dictionary", label: "kind:dictionary", desc: "class" },
  { prefix: "is:fav", label: "is:fav", desc: "favorites" },
  { prefix: "in:journal", label: "in:journal", desc: "journals" },
  { prefix: ">", label: ">", desc: "commands" },
] as const;

function formatSourceLabel(storageType: string, projectId: number | null): string {
  return storageType === "reference" || projectId !== null ? "Project" : "Knowledge Base";
}

/**
 * Safely renders FTS5 `<<<...>>>` highlight markers without using dangerouslySetInnerHTML.
 */
function renderHighlighted(text: string) {
  const parts = text.split(/(<<<[\s\S]*?>>>)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("<<<") && part.endsWith(">>>")) {
      return (
        <mark
          key={idx}
          className="bg-amber-accent/25 text-[var(--text-primary)] rounded px-0.5 font-semibold"
        >
          {part.slice(3, -3)}
        </mark>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function SearchDialog({
  open,
  onClose,
  onSelectFile,
  includeJournal = false,
  commands = [],
  recentFiles = [],
}: SearchDialogProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const trimmed = query.trim();
  const isCommandMode = trimmed.startsWith(">");
  const isEmpty = trimmed.length === 0;

  const filteredCommands = useMemo(() => {
    if (!isCommandMode) return [];
    const needle = trimmed.slice(1).trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(needle) ||
        (c.hint && c.hint.toLowerCase().includes(needle))
    );
  }, [isCommandMode, trimmed, commands]);

  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
    };
  }, []);

  // Reset state when dialog opens
  useEffect(() => {
    if (open) {
      setQuery("");
      setResults([]);
      setSearchError(null);
      setSelectedIdx(0);
      setLoading(false);
      setCopiedId(null);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  // Debounced search (skipped in command mode or empty query)
  useEffect(() => {
    if (!open || !trimmed || isCommandMode) {
      setResults([]);
      setSearchError(null);
      setSelectedIdx(0);
      setLoading(false);
      return;
    }

    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    const controller = new AbortController();

    searchTimeoutRef.current = setTimeout(async () => {
      setLoading(true);
      setSearchError(null);
      try {
        const url = includeJournal
          ? `/api/search?q=${encodeURIComponent(query)}&include_journal=1`
          : `/api/search?q=${encodeURIComponent(query)}`;
        const response = await fetch(url, { signal: controller.signal });
        if (response.ok) {
          const data = await response.json();
          if (!controller.signal.aborted) {
            setResults(data || []);
            setSearchError(null);
            setSelectedIdx(0);
          }
        } else if (!controller.signal.aborted) {
          const body = await response.json().catch(() => ({}));
          setResults([]);
          setSearchError(
            typeof body?.error === "string" && body.error.trim()
              ? body.error.trim()
              : `Search failed (HTTP ${response.status})`
          );
          setSelectedIdx(0);
        }
      } catch (error: any) {
        if (error?.name === "AbortError") return;
        console.error("Search failed:", error);
        setResults([]);
        setSearchError("Search request failed");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 200);

    return () => {
      if (searchTimeoutRef.current) {
        clearTimeout(searchTimeoutRef.current);
      }
      controller.abort();
    };
  }, [query, trimmed, isCommandMode, open, includeJournal]);

  const activeItemsCount = isCommandMode
    ? filteredCommands.length
    : isEmpty
      ? recentFiles.length
      : results.length;

  // Keep the keyboard-selected row visible inside the scrollable list.
  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-palette-idx="${selectedIdx}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIdx, open, isCommandMode, isEmpty, results.length, filteredCommands.length]);

  const handleCopyId = async (id: number) => {
    const label = `#${id}`;
    try {
      await navigator.clipboard?.writeText(label);
      setCopiedId(id);
      toast.success(`Copied ${label}`);
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  const applyChip = (prefix: string) => {
    const cur = query.trim();
    const next =
      !cur || prefix === "#" || prefix === ">"
        ? prefix
        : `${cur} ${prefix}`;
    setQuery(next);
    setSearchError(null);
    setSelectedIdx(0);
    inputRef.current?.focus();
  };

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (activeItemsCount > 0) {
        setSelectedIdx((prev) => Math.min(prev + 1, activeItemsCount - 1));
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter" && activeItemsCount > 0) {
      e.preventDefault();
      if (isCommandMode) {
        const cmd = filteredCommands[selectedIdx];
        if (cmd) {
          onClose();
          cmd.onRun();
        }
      } else if (isEmpty) {
        const recent = recentFiles[selectedIdx];
        if (recent) onSelectFile(recent);
      } else {
        const hit = results[selectedIdx];
        if (hit) onSelectFile(hit);
      }
    }
  };

  const handleSelectResult = (result: SearchResult) => {
    onSelectFile(result);
  };

  const handleRunCommand = (cmd: PaletteCommand) => {
    onClose();
    cmd.onRun();
  };

  const countLabel = isCommandMode
    ? `${filteredCommands.length} command${filteredCommands.length === 1 ? "" : "s"}`
    : !isEmpty && !loading && !searchError
      ? `${results.length} result${results.length === 1 ? "" : "s"}`
      : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Search"
      hideHeader
      widthClass="max-w-[600px]"
      positionClass="left-1/2 top-[16vh] -translate-x-1/2"
    >
      <div className="-m-5 overflow-hidden rounded-xl">
        <div className="relative flex items-center border-b border-[var(--border)]">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchError(null);
              setSelectedIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search files, #id, tag:name, or > commands..."
            className="w-full pl-6 pr-20 py-5 text-base bg-transparent outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:ring-1 focus:ring-amber-accent/30 transition-all"
          />
          {query.length > 0 && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setSearchError(null);
                setSelectedIdx(0);
                inputRef.current?.focus();
              }}
              className="absolute right-12 p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors"
            >
              <X className="w-4 h-4" aria-hidden />
            </button>
          )}
        </div>

        <div ref={listRef} className="max-h-[420px] overflow-y-auto scrollbar-thin">
          {isCommandMode ? (
            filteredCommands.length === 0 ? (
              <div className="flex flex-col items-center py-10 text-[var(--text-secondary)] gap-2">
                <Command className="w-7 h-7 opacity-30" aria-hidden />
                <p className="text-sm font-medium">No matching commands</p>
              </div>
            ) : (
              <div className="p-1">
                <div className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  Commands
                </div>
                {filteredCommands.map((cmd, idx) => (
                  <button
                    key={cmd.id}
                    type="button"
                    data-palette-idx={idx}
                    onClick={() => handleRunCommand(cmd)}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    className={`w-full px-5 py-3 text-left rounded-lg transition-all duration-150 flex items-center justify-between gap-3 ${
                      idx === selectedIdx
                        ? "bg-[var(--accent-soft)]"
                        : "hover:bg-[var(--accent-soft)]/60"
                    }`}
                  >
                    <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
                      <Command className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden />
                      {cmd.label}
                    </span>
                    {cmd.hint && (
                      <span className="text-[11px] text-[var(--text-secondary)] truncate">
                        {cmd.hint}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )
          ) : isEmpty ? (
            <div className="p-2 space-y-2">
              {recentFiles.length > 0 && (
                <div>
                  <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Recent
                  </div>
                  {recentFiles.map((file, idx) => (
                    <div
                      key={file.id}
                      data-palette-idx={idx}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      className={`group flex items-center gap-1 rounded-lg transition-all duration-150 pr-2 ${
                        idx === selectedIdx
                          ? "bg-[var(--accent-soft)]"
                          : "hover:bg-[var(--accent-soft)]/60"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectResult(file)}
                        className="flex-1 min-w-0 px-4 py-2.5 text-left flex flex-col gap-0.5"
                      >
                        <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                          {file.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] truncate">
                          #{file.id} · {formatSourceLabel(file.storage_type, file.project_id)} · {file.path}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-label={`Copy #${file.id}`}
                        title={`Copy #${file.id} for AI prompts`}
                        onClick={() => void handleCopyId(file.id)}
                        className="p-1.5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--accent)] hover:bg-[var(--bg-primary)]/70 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                      >
                        {copiedId === file.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden />
                        ) : (
                          <Copy className="w-3.5 h-3.5" aria-hidden />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="px-3 py-2 border-t border-[var(--border)]/60 flex flex-wrap gap-1.5 text-[11px] text-[var(--text-secondary)]">
                {FILTER_CHIPS.map((chip) => (
                  <button
                    key={chip.prefix}
                    type="button"
                    onClick={() => applyChip(chip.prefix)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:border-[var(--border-strong)] hover:bg-[var(--accent-soft)] transition-colors"
                  >
                    <code className="text-[var(--accent)] font-mono">{chip.label}</code>
                    <span>{chip.desc}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : loading ? (
            <div className="p-6 space-y-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex flex-col gap-2 px-1">
                  <div className="skeleton h-4 w-3/4 opacity-20" />
                  <div className="skeleton h-3 w-1/4 opacity-10" />
                </div>
              ))}
            </div>
          ) : searchError ? (
            <div role="alert" className="flex flex-col items-center py-10 px-6 text-center gap-2">
              <AlertCircle className="w-7 h-7 text-[var(--danger)]" aria-hidden />
              <p className="text-sm font-medium text-[var(--text-primary)]">Couldn&apos;t run that search</p>
              <p className="text-xs text-[var(--text-secondary)] break-words max-w-md">{searchError}</p>
            </div>
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-[var(--text-secondary)] gap-3">
              <Search className="w-8 h-8 opacity-30" aria-hidden />
              <p className="text-sm font-medium">No results found</p>
              <p className="text-xs opacity-60 italic">Try a different search term or filter</p>
            </div>
          ) : (
            <div className="p-1">
              {results.map((result, idx) => (
                <div
                  key={result.id}
                  data-palette-idx={idx}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className={`group flex items-start gap-1 rounded-lg transition-all duration-200 pr-2 ${
                    idx === selectedIdx
                      ? "bg-[var(--accent-soft)]"
                      : "hover:bg-[var(--accent-soft)]/60"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectResult(result)}
                    className="flex-1 min-w-0 px-5 py-3.5 text-left flex flex-col gap-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold transition-colors text-[var(--text-primary)] truncate">
                        {result.title_highlight
                          ? renderHighlighted(result.title_highlight)
                          : result.title}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {result.match_source === "vector" && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider bg-amber-accent/15 text-[var(--accent)] border border-amber-accent/30">
                            semantic
                          </span>
                        )}
                        {result.content_class && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider bg-[var(--bg-tertiary)] text-[var(--text-secondary)] border border-[var(--border)]">
                            {result.content_class}
                          </span>
                        )}
                      </div>
                    </div>
                    {result.best_chunk?.heading_path && result.best_chunk.heading_path !== result.title && (
                      <div className="text-[11px] text-[var(--accent)]/90 truncate">
                        § {result.best_chunk.heading_path}
                        {result.best_chunk.line_start ? ` (L${result.best_chunk.line_start})` : ""}
                      </div>
                    )}
                    {result.match_excerpt && (
                      <div className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed">
                        {renderHighlighted(result.match_excerpt)}
                      </div>
                    )}
                    <div className="text-[11px] transition-colors text-[var(--text-secondary)]/80 truncate">
                      #{result.id} · {formatSourceLabel(result.storage_type, result.project_id)} · {result.path}
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Copy #${result.id}`}
                    title={`Copy #${result.id} for AI prompts`}
                    onClick={() => void handleCopyId(result.id)}
                    className="mt-3 p-1.5 rounded-md text-[var(--text-tertiary)] hover:text-[var(--accent)] hover:bg-[var(--bg-primary)]/70 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                  >
                    {copiedId === result.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-[var(--border)] bg-[var(--bg-secondary)]/40 px-4 py-2 text-[11px] text-[var(--text-secondary)] flex items-center justify-between gap-2">
          <span>↑↓ navigate · ↵ open · Esc close</span>
          {countLabel && <span className="font-mono">{countLabel}</span>}
        </div>
      </div>
    </Dialog>
  );
}

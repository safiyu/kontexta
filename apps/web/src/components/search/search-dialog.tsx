"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Command, Search } from "lucide-react";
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
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);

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

  // Reset state when dialog opens
  useEffect(() => {
    if (open) {
      setQuery("");
      setResults([]);
      setSelectedIdx(0);
      setLoading(false);
      // Auto-focus input
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  // Debounced search (skipped in command mode or empty query)
  useEffect(() => {
    if (!open || !trimmed || isCommandMode) {
      setResults([]);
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
      try {
        const url = includeJournal
          ? `/api/search?q=${encodeURIComponent(query)}&include_journal=1`
          : `/api/search?q=${encodeURIComponent(query)}`;
        const response = await fetch(url, { signal: controller.signal });
        if (response.ok) {
          const data = await response.json();
          if (!controller.signal.aborted) {
            setResults(data || []);
            setSelectedIdx(0);
          }
        } else if (!controller.signal.aborted) {
          setResults([]);
          setSelectedIdx(0);
        }
      } catch (error: any) {
        if (error?.name === "AbortError") return;
        console.error("Search failed:", error);
        setResults([]);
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
        <div className="relative">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search files, #id, tag:name, or > commands..."
            className="w-full px-6 py-5 text-base bg-transparent border-b border-[var(--border)] outline-none text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:ring-1 focus:ring-amber-accent/30 transition-all"
          />
        </div>

        <div className="max-h-[420px] overflow-y-auto scrollbar-thin">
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
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => handleSelectResult(file)}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      className={`w-full px-4 py-2.5 text-left rounded-lg transition-all duration-150 flex flex-col gap-0.5 ${
                        idx === selectedIdx
                          ? "bg-[var(--accent-soft)]"
                          : "hover:bg-[var(--accent-soft)]/60"
                      }`}
                    >
                      <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                        {file.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        #{file.id} · {file.storage_type} · {file.path}
                      </div>
                    </button>
                  ))}
                </div>
              )}
              <div className="px-3 py-2 border-t border-[var(--border)]/60 flex flex-wrap gap-2 text-[11px] text-[var(--text-secondary)]">
                <span><code className="text-[var(--accent)]">#42</code> by ID</span>
                <span>·</span>
                <span><code className="text-[var(--accent)]">tag:name</code> filter tag</span>
                <span>·</span>
                <span><code className="text-[var(--accent)]">kind:dictionary</code> class</span>
                <span>·</span>
                <span><code className="text-[var(--accent)]">is:fav</code> favorites</span>
                <span>·</span>
                <span><code className="text-[var(--accent)]">&gt;</code> commands</span>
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
          ) : results.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-[var(--text-secondary)] gap-3">
              <Search className="w-8 h-8 opacity-30" aria-hidden />
              <p className="text-sm font-medium">No results found</p>
              <p className="text-xs opacity-60 italic">Try a different search term or filter</p>
            </div>
          ) : (
            <div className="p-1">
              {results.map((result, idx) => (
                <button
                  key={result.id}
                  type="button"
                  onClick={() => handleSelectResult(result)}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className={`w-full px-5 py-3.5 text-left rounded-lg transition-all duration-200 flex flex-col gap-1 ${
                    idx === selectedIdx
                      ? "bg-[var(--accent-soft)]"
                      : "hover:bg-[var(--accent-soft)]/60"
                  }`}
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
                    #{result.id} · {result.storage_type} · {result.path}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

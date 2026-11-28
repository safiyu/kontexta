"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarDays, CopyCheck, ExternalLink, FileWarning, Layers, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { HygieneReport } from "kxta-core";

type Tab = "duplicates" | "overlaps" | "stale";

export function HygieneClient() {
  const router = useRouter();
  const [report, setReport] = useState<HygieneReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [includeJournal, setIncludeJournal] = useState(false);
  const [tab, setTab] = useState<Tab>("duplicates");
  const includeJournalRef = useRef(includeJournal);
  includeJournalRef.current = includeJournal;
  const reportAbortRef = useRef<AbortController | null>(null);

  const fetchReport = useCallback(async (withJournal: boolean) => {
    reportAbortRef.current?.abort();
    const controller = new AbortController();
    reportAbortRef.current = controller;
    setLoading(true);
    try {
      const url = withJournal ? "/api/hygiene?include_journal=1" : "/api/hygiene";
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
    void fetchReport(includeJournal);
    return () => {
      reportAbortRef.current?.abort();
    };
  }, [fetchReport, includeJournal]);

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
        toast.error("Local embedding model unavailable; chunking completed without vectors.");
      } else {
        toast.success(
          `Indexed ${body.chunked_files ?? 0} file(s), embedded ${body.embedded_chunks ?? 0} chunk(s)` +
            (body.pending_chunks ? ` (${body.pending_chunks} remaining)` : "")
        );
      }
      await fetchReport(includeJournalRef.current);
    } catch (e: any) {
      toast.error(`Failed to build embeddings: ${e?.message ?? "Network error"}`);
    } finally {
      setBuilding(false);
    }
  };

  const stats = report?.embedding_stats;
  const coveragePct =
    stats && stats.total_chunks > 0
      ? Math.round((stats.embedded_chunks / stats.total_chunks) * 100)
      : 0;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <header className="h-14 px-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/80 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="btn btn-sm inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
            Vault
          </button>
          <div className="flex items-center gap-2 font-bold text-sm tracking-wider uppercase">
            <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            Knowledge Hygiene
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIncludeJournal((v) => !v)}
            aria-pressed={includeJournal}
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${includeJournal ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
          >
            <CalendarDays className="w-3.5 h-3.5" aria-hidden />
            Journal
          </button>
          <button
            type="button"
            onClick={handleBuildEmbeddings}
            disabled={building}
            className="btn btn-sm btn-primary text-xs inline-flex items-center gap-1.5"
          >
            <Layers className="w-3.5 h-3.5" aria-hidden />
            {building ? "Building Embeddings…" : "Build Embeddings"}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-6 space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
          <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Files</div>
            <div className="text-xl font-bold mt-1">{stats?.total_files ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Chunks</div>
            <div className="text-xl font-bold mt-1">{stats?.total_chunks ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Vector Coverage</div>
            <div className="text-xl font-bold mt-1">{coveragePct}%</div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Duplicates</div>
            <div className="text-xl font-bold mt-1">{report?.summary.duplicates_count ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Dict Overlaps</div>
            <div className="text-xl font-bold mt-1">{report?.summary.dictionary_overlaps_count ?? 0}</div>
          </div>
          <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">Stale Refs</div>
            <div className="text-xl font-bold mt-1">{report?.summary.stale_references_count ?? 0}</div>
          </div>
        </div>

        <div className="flex items-center gap-2 border-b border-[var(--border)] pb-2">
          <button
            type="button"
            onClick={() => setTab("duplicates")}
            className={`btn btn-sm ${tab === "duplicates" ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
          >
            Near-Duplicates ({report?.summary.duplicates_count ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("overlaps")}
            className={`btn btn-sm ${tab === "overlaps" ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
          >
            Note vs Dictionary ({report?.summary.dictionary_overlaps_count ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTab("stale")}
            className={`btn btn-sm ${tab === "stale" ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
          >
            Stale References ({report?.summary.stale_references_count ?? 0})
          </button>
        </div>

        {loading ? (
          <div className="py-16 text-center text-sm text-[var(--text-secondary)]">
            Analyzing knowledge hygiene…
          </div>
        ) : tab === "duplicates" ? (
          report?.duplicates.length ? (
            <div className="space-y-3">
              {report.duplicates.map((pair, idx) => (
                <div
                  key={`${pair.file_a.id}-${pair.file_b.id}-${idx}`}
                  className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-amber-accent/15 text-[var(--accent)] text-xs font-bold">
                        {Math.round(pair.similarity * 100)}% similar
                      </span>
                      <span className="text-sm font-semibold truncate">
                        #{pair.file_a.id} {pair.file_a.title} ↔ #{pair.file_b.id} {pair.file_b.title}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {pair.file_a.path} · {pair.file_b.path}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => router.push(`/?file=${pair.file_a.id}`)}
                      className="btn btn-sm inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden />
                      Open #{pair.file_a.id}
                    </button>
                    <button
                      type="button"
                      onClick={() => router.push(`/?file=${pair.file_b.id}`)}
                      className="btn btn-sm inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden />
                      Open #{pair.file_b.id}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-14 flex flex-col items-center gap-2 text-[var(--text-secondary)]">
              <CopyCheck className="w-8 h-8 opacity-40" aria-hidden />
              <p className="text-sm">
                {stats && stats.embedded_chunks === 0
                  ? "No chunk embeddings built yet — click Build Embeddings to detect duplicates."
                  : "No near-duplicate files detected."}
              </p>
            </div>
          )
        ) : tab === "overlaps" ? (
          report?.dictionary_overlaps.length ? (
            <div className="space-y-3">
              {report.dictionary_overlaps.map((o, idx) => (
                <div
                  key={`${o.note.id}-${o.dictionary.id}-${idx}`}
                  className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 text-xs font-bold">
                        {Math.round(o.similarity * 100)}% overlap
                      </span>
                      <span className="text-sm font-semibold truncate">
                        Note #{o.note.id} ({o.note.title}) ↔ Dictionary #{o.dictionary.id} ({o.dictionary.title})
                      </span>
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {o.note.path} · {o.dictionary.path}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => router.push(`/?file=${o.note.id}`)}
                      className="btn btn-sm inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden />
                      Open Note
                    </button>
                    <button
                      type="button"
                      onClick={() => router.push(`/?file=${o.dictionary.id}`)}
                      className="btn btn-sm inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden />
                      Open Dictionary
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-14 flex flex-col items-center gap-2 text-[var(--text-secondary)]">
              <CopyCheck className="w-8 h-8 opacity-40" aria-hidden />
              <p className="text-sm">No note-vs-dictionary overlaps detected.</p>
            </div>
          )
        ) : report?.stale_references.length ? (
          <div className="space-y-3">
            {report.stale_references.map((sr, idx) => (
              <div
                key={`${sr.file_id}-${sr.referenced_path}-${idx}`}
                className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <FileWarning className="w-4 h-4 text-amber-accent shrink-0" aria-hidden />
                    <span className="text-sm font-semibold truncate">
                      #{sr.file_id} {sr.file_title} (line {sr.line})
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    Missing path <code className="text-[var(--accent)]">{sr.referenced_path}</code> in project{" "}
                    <strong>{sr.project_name}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => router.push(`/?file=${sr.file_id}`)}
                  className="btn btn-sm shrink-0 inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" aria-hidden />
                  Open in Vault
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="py-14 flex flex-col items-center gap-2 text-[var(--text-secondary)]">
            <CopyCheck className="w-8 h-8 opacity-40" aria-hidden />
            <p className="text-sm">No stale project file references found.</p>
          </div>
        )}
      </main>
    </div>
  );
}

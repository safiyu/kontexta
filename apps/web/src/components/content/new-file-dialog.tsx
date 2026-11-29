"use client";

import { useState, useEffect, useRef } from "react";
import { BookOpen, FileText } from "lucide-react";
import { Dialog } from "../ui/dialog";
import { KB_BUCKETS, bucketOf, formatForFolder, isHtmlResources, isJournalFolder, type KbFormat } from "@/lib/kb-layout";

type NewFileKind = "dictionary" | "note";

interface NewFileDialogProps {
  open: boolean;
  onClose: () => void;
  onCreate: (title: string, content: string, destination: "knowledge" | "project" | "kontexta", folder?: string, format?: KbFormat, kind?: NewFileKind) => Promise<boolean>;
  currentProjectId: number | null;
  availableFolders: string[];
  /** Preselected folder (from the tree). Empty string / undefined = pick manually. */
  defaultFolder?: string;
  showJournal?: boolean;
}

function inferKindFromFolder(f: string): NewFileKind | null {
  const norm = f.replace(/^\/+|\/+$/g, "");
  if (norm.startsWith("knowledge/dictionary") || norm.startsWith("knowledge/urlclips")) return "dictionary";
  if (norm.startsWith("knowledge/notes")) return "note";
  return null;
}

export function NewFileDialog({ open, onClose, onCreate, currentProjectId, availableFolders, defaultFolder, showJournal = false }: NewFileDialogProps) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [folder, setFolder] = useState("");
  const [destination, setDestination] = useState<"knowledge" | "project" | "kontexta">(
    currentProjectId ? "project" : "knowledge"
  );
  const [format, setFormat] = useState<KbFormat>("md");
  const [kind, setKind] = useState<NewFileKind>("note");
  const [loading, setLoading] = useState(false);

  const prevOpenRef = useRef(false);
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      const initialDest = currentProjectId ? "project" : "knowledge";
      setDestination(initialDest);
      const initialFolder = initialDest === "knowledge" ? (defaultFolder ?? "") : "";
      setFolder(initialFolder);
      const inferred = initialDest === "knowledge" ? formatForFolder(initialFolder) : null;
      setFormat(inferred ?? "md");
      setKind(initialDest === "knowledge" ? (inferKindFromFolder(initialFolder) ?? "note") : "note");
      setTitle("");
      setContent("");
    }
    prevOpenRef.current = open;
  }, [open, currentProjectId, defaultFolder]);

  useEffect(() => {
    if (destination !== "knowledge") return;
    const inferred = inferKindFromFolder(folder);
    if (inferred) setKind(inferred);
  }, [folder, destination]);

  useEffect(() => {
    if (destination !== "knowledge") return;
    const inferred = formatForFolder(folder);
    if (inferred) setFormat(inferred);
  }, [folder, destination]);

  const isKb = destination === "knowledge";
  const kbBucket = isKb ? bucketOf(folder) : null;
  const formatLocked = isKb && kbBucket !== null && !isHtmlResources(folder);
  const suggestedFolders = isKb
    ? availableFolders.filter(
        (f) =>
          KB_BUCKETS.some((b) => f === b || f.startsWith(`${b}/`) || f.startsWith(`${b}\\`)) &&
          (showJournal || !isJournalFolder(f))
      )
    : availableFolders;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setLoading(true);
    try {
      const created = await onCreate(title, content, destination, folder || undefined, format, isKb ? kind : undefined);
      if (created) {
        setTitle("");
        setContent("");
        setFolder("");
        setKind("note");
        onClose();
      }
    } catch (error) {
      console.error("Failed to create file:", error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="New file" widthClass="max-w-lg">
      <form onSubmit={handleSubmit}>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Architecture Overview"
                className="input w-full"
                required
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Folder</label>
              {suggestedFolders.length > 0 ? (
                <select
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  className="input w-full cursor-pointer"
                  required={isKb}
                >
                  {!isKb && <option value="">Root level</option>}
                  {isKb && <option value="" disabled>Pick a folder</option>}
                  {suggestedFolders.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  placeholder={isKb ? "e.g. knowledge/topic" : "No folders yet, type to create"}
                  className="input w-full"
                />
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">Destination</label>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setDestination("knowledge")}
                aria-pressed={destination === "knowledge"}
                className={`flex-1 py-2 px-3 rounded-lg border text-xs font-semibold transition-all ${
                  destination === "knowledge"
                    ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]"
                    : "border-[var(--border)] bg-[var(--bg-secondary)]/50 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Knowledge Base
              </button>
              {currentProjectId && (
                <button
                  type="button"
                  onClick={() => setDestination("project")}
                  aria-pressed={destination === "project"}
                  className={`flex-1 py-2 px-3 rounded-lg border text-xs font-semibold transition-all ${
                    destination === "project"
                      ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]"
                      : "border-[var(--border)] bg-[var(--bg-secondary)]/50 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Project Root
                </button>
              )}
            </div>
          </div>

          {isKb && (
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Content class
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setKind("note")}
                  aria-pressed={kind === "note"}
                  className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                    kind === "note"
                      ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]"
                      : "border-[var(--border)] bg-[var(--bg-secondary)]/40 text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <FileText className={`w-4 h-4 mt-0.5 shrink-0 ${kind === "note" ? "text-[var(--accent)]" : ""}`} aria-hidden />
                  <div className="min-w-0">
                    <div className="text-xs font-bold">Note</div>
                    <div className="text-[11px] opacity-80 leading-snug mt-0.5">Working notes &amp; drafts</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setKind("dictionary")}
                  aria-pressed={kind === "dictionary"}
                  className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                    kind === "dictionary"
                      ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]"
                      : "border-[var(--border)] bg-[var(--bg-secondary)]/40 text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <BookOpen className={`w-4 h-4 mt-0.5 shrink-0 ${kind === "dictionary" ? "text-[var(--accent)]" : ""}`} aria-hidden />
                  <div className="min-w-0">
                    <div className="text-xs font-bold">Dictionary</div>
                    <div className="text-[11px] opacity-80 leading-snug mt-0.5">Authoritative source of truth</div>
                  </div>
                </button>
              </div>
            </div>
          )}

          {isKb && (
            <div>
              <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
                Format
                {formatLocked && (
                  <span className="ml-2 text-[var(--text-tertiary)] font-normal italic">(fixed by {kbBucket}/)</span>
                )}
              </label>
              <div className="flex gap-2">
                {(["md", "mmd", "html"] as const).map((f) => {
                  const active = format === f;
                  const disabled = formatLocked && !active;
                  return (
                    <button
                      key={f}
                      type="button"
                      onClick={() => !disabled && setFormat(f)}
                      disabled={disabled}
                      title={disabled ? `Not allowed in ${kbBucket}/` : undefined}
                      aria-pressed={active}
                      className={`flex-1 py-1.5 px-3 rounded-lg border text-xs font-mono font-semibold transition-all ${
                        active
                          ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]"
                          : "border-[var(--border)] bg-[var(--bg-secondary)]/40 text-[var(--text-secondary)]"
                      } ${disabled ? "opacity-40 cursor-not-allowed" : "hover:border-[var(--border-strong)]"}`}
                    >
                      .{f}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5">
              Content ({format === "html" ? "HTML" : format === "mmd" ? "Mermaid" : "Markdown"})
            </label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                format === "html"
                  ? "<h1>Report</h1>"
                  : format === "mmd"
                    ? "graph TD\n  A --> B"
                    : "# Introduction\nStart typing here..."
              }
              rows={7}
              className="input w-full font-mono text-xs resize-none"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2.5 mt-5">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-md btn-outline"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={loading || !title.trim() || (isKb && !folder)}
            className="btn btn-md btn-primary"
          >
            {loading ? "Creating..." : "Create file"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

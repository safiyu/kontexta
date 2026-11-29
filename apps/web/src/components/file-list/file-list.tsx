"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, RotateCw, Search, X, FolderOpen } from "lucide-react";
import { toast } from "sonner";
import { FileListFilter } from "./file-list-filter";
import { FileItem } from "./file-item";
import { UploadFilesDialog } from "./upload-files-dialog";
import { ClipUrlDialog } from "./clip-url-dialog";
import { OnboardModal } from "./onboard-modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DeleteConfirmDialog } from "@/components/content/delete-confirm-dialog";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { isRootKnowledgeFolder } from "@/lib/kb-layout";

interface Project {
  id: number;
  name: string;
  path: string;
  remote_url: string | null;
  agent_rules?: { status: "none" | "outdated" | "up_to_date"; latest_version: string };
}

interface File {
  id: number;
  path: string;
  title: string;
  updated_at: string;
  created_at: string;
  project_id?: number;
  size_bytes?: number | null;
  est_tokens?: number | null;
  favorite?: boolean;
  tags?: string[] | null;
  content_class?: "dictionary" | "note" | "journal" | "project" | null;
}

type SortBy = "name" | "updated_at" | "created_at";

interface FileListProps {
  files: File[];
  selectedFileId: number | null;
  onSelectFile: (fileId: number) => void;
  sortBy: SortBy;
  onSortChange: (sortBy: SortBy) => void;
  selectedFolder: string | null;
  selectedProject: Project | null;
  selectedSection?: "projects" | "knowledge" | "favorites" | "tags" | null;
  basePath?: string | null;
  onUnregisterProject?: () => void;
  onDeleteFolder?: () => void;
  loading?: boolean;
  projects?: Project[];
  onUploaded?: () => void;
  onRefresh: () => void;
  /** Called after an agent is onboarded; should reload the projects list (rules status) as well as files. */
  onOnboarded?: () => void;
  refreshing?: boolean;
  onNewFile: () => void;
  onToggleFavorite?: (fileId: number, next: boolean) => void;
  onDeleteFile?: (fileId: number) => void | Promise<void>;
  showJournal?: boolean;
}

const FILE_LIST_PAGE_SIZE = 150;

export function FileList({
  files,
  selectedFileId,
  onSelectFile,
  sortBy,
  onSortChange,
  selectedFolder,
  selectedProject,
  selectedSection,
  basePath,
  onUnregisterProject,
  onDeleteFolder,
  loading,
  projects,
  onUploaded,
  onRefresh,
  onOnboarded,
  refreshing,
  onNewFile,
  onToggleFavorite,
  onDeleteFile,
  showJournal = false,
}: FileListProps) {
  const [filter, setFilter] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [clipDialogOpen, setClipDialogOpen] = useState(false);
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(FILE_LIST_PAGE_SIZE);
  const [pendingDeleteFile, setPendingDeleteFile] = useState<{ id: number; title: string } | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  useEffect(() => {
    setSelectedIds(new Set());
    setVisibleLimit(FILE_LIST_PAGE_SIZE);
  }, [selectedFolder, selectedProject?.id, selectedSection, filter, sortBy]);

  const filteredAndSorted = useMemo(() => {
    let result = [...files];

    // Normalize separators and handle nulls safely to prevent UI crashes.
    const norm = (p: string | null | undefined) => (p || "").replace(/\\/g, "/").replace(/\/+$/, "");
    
    const isInFolder = (filePath: string | null | undefined, folderBase: string | null | undefined) => {
      if (!filePath || !folderBase) return false;
      const f = norm(filePath);
      const b = norm(folderBase) + "/";
      if (!f.startsWith(b)) return false;
      const rel = f.slice(b.length);
      return rel.length > 0 && !rel.includes("/");
    };

    const isUnderFolder = (filePath: string | null | undefined, folderBase: string | null | undefined) => {
      if (!filePath || !folderBase) return false;
      const f = norm(filePath);
      const b = norm(folderBase) + "/";
      return f.startsWith(b);
    };

    if (selectedSection === "projects") {
      if (selectedProject) {
        const base = basePath || selectedProject.path;
        if (base) {
          const normalizedBase = norm(base) + "/";
          if (selectedFolder) {
            // Recursive: show every file under the selected folder, not
            // just direct children: otherwise picking a folder with only
            // subfolders looks empty.
            const folderPrefix = normalizedBase + norm(selectedFolder);
            result = result.filter((f) => isUnderFolder(f.path, folderPrefix));
          } else {
            // No folder selected: show ALL files in the project (recursive),
            // not just files directly at the project root: many projects
            // keep all their context files in subfolders (e.g. `.claude/`).
            result = result.filter((f) => f.project_id === selectedProject.id);
          }
        } else {
          result = result.filter((f) => f.project_id === selectedProject.id);
        }
      } else {
        result = [];
      }
    } else if (selectedSection === "favorites") {
      // files is already pre-filtered by page.tsx, and favorites ignore folders
      result = [...files];
    } else if (selectedSection === "tags") {
      // The parent already filtered `files` by the selected tag: show them as-is.
      result = [...files];
    } else if (selectedSection === "knowledge") {
      result = result.filter((f) => !f.project_id);
      if (basePath) {
        const normalizedBase = norm(basePath) + "/";
        if (selectedFolder) {
          // Recursive: same reasoning as the projects branch above.
          const folderPrefix = normalizedBase + norm(selectedFolder);
          result = result.filter((f) => isUnderFolder(f.path, folderPrefix));
        } else {
          // KB root: show all KB files (recursive). The folder tree
          // shows nested files at every depth: middle pane should match
          // it. The previous "direct children only" comment was wrong:
          // KB files all have !project_id, no cross-project leakage risk.
          // Already filtered by !project_id above.
        }
      }
    } else {
      result = [];
    }

    switch (sortBy) {
      case "name":
        result.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case "updated_at":
        result.sort(
          (a, b) =>
            new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        );
        break;
      case "created_at":
        result.sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        );
        break;
    }

    const trimmedFilter = filter.trim();
    if (trimmedFilter) {
      const explicitIdMatch = /^(?:#|(?:(?:file_)?id|file):\s*#?)(\d+)$/i.exec(trimmedFilter);
      if (explicitIdMatch) {
        const targetId = Number(explicitIdMatch[1]);
        result = result.filter((f) => f.id === targetId);
      } else {
        const q = trimmedFilter.toLowerCase();
        const bareId = /^\d+$/.test(trimmedFilter) ? Number(trimmedFilter) : null;
        result = result.filter(
          (f) => (bareId !== null && f.id === bareId) || f.title.toLowerCase().includes(q)
        );
      }
    }

    return result;
  }, [files, sortBy, selectedFolder, selectedProject, selectedSection, basePath, filter]);

  useEffect(() => {
    if (selectedFileId == null) return;
    const idx = filteredAndSorted.findIndex((f) => f.id === selectedFileId);
    if (idx >= visibleLimit) {
      setVisibleLimit(idx + FILE_LIST_PAGE_SIZE);
    }
  }, [selectedFileId, filteredAndSorted, visibleLimit]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-1.5 px-2 py-2 border-b border-[var(--border)] bg-[var(--bg-secondary)]/30">
        <div>
          <DropdownMenu
            align="start"
            trigger={
              <button type="button" className="btn btn-sm btn-primary" title="Add content to the knowledge base">
                + New <span className="opacity-80 text-xs">▾</span>
              </button>
            }
            items={[
              { label: "New File", icon: <span>+</span>, onSelect: onNewFile },
              { label: "Upload Files", icon: <span>↑</span>, onSelect: () => setUploadOpen(true) },
              { label: "Clip URL", icon: <ArrowUpRight className="w-3.5 h-3.5" aria-hidden />, onSelect: () => setClipDialogOpen(true) },
            ]}
          />
        </div>
        {selectedSection === "projects" && selectedProject && (
          <div>
            <DropdownMenu
              align="start"
              trigger={
                <button type="button" className="btn btn-sm btn-outline" title="Project actions">
                  Project <span className="opacity-60 text-xs">▾</span>
                </button>
              }
              items={[
                {
                  label: "Export ZIP",
                  icon: <span>↓</span>,
                  onSelect: () => {
                    const url = selectedFolder
                      ? `/api/export/zip?project_id=${selectedProject.id}&folder=${encodeURIComponent(selectedFolder)}`
                      : `/api/export/zip?project_id=${selectedProject.id}`;
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "";
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                  },
                },
                { label: "Scan for New Files", icon: <Search className="w-3.5 h-3.5" aria-hidden />, onSelect: onRefresh },
                { label: "Onboard Agent", icon: <span>✨</span>, onSelect: () => setOnboardOpen(true) },
                ...(!selectedFolder && onUnregisterProject
                  ? [{ label: "Unregister", icon: <X className="w-3.5 h-3.5" aria-hidden />, onSelect: onUnregisterProject, destructive: true }]
                  : []),
              ]}
            />
          </div>
        )}
        <button
          type="button"
          onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()); }}
          className={`btn btn-sm ml-auto ${selectMode ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--border-strong)]" : "btn-outline"}`}
          title="Toggle multi-select"
        >
          {selectMode ? "Done" : "Select"}
        </button>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className={`btn btn-icon-sm btn-outline ${refreshing ? "opacity-50" : ""}`}
          title="Refresh (scan disk for changes)"
          aria-label="Refresh"
        >
          <RotateCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </div>
      {selectedSection === "projects" && selectedProject && selectedProject.agent_rules && selectedProject.agent_rules.status !== "up_to_date" && (
        <div className="px-3 py-2 flex items-center justify-between gap-3 text-[11px] bg-amber-500/5 border-b border-amber-500/20 text-amber-600 dark:text-amber-400">
          <span>
            {selectedProject.agent_rules.status === "none"
              ? "This project has no agent instructions file yet - your AI agent won't know Kontexta is registered."
              : `This project's agent rules are outdated (v${selectedProject.agent_rules.latest_version} available).`}
          </span>
          <button
            type="button"
            onClick={() => setOnboardOpen(true)}
            className="btn btn-sm shrink-0"
          >
            Onboard Agent
          </button>
        </div>
      )}
      <div className="bp-annotation bp-dashed px-3 py-2 flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border)]">
        <span>
          {filteredAndSorted.length} {filteredAndSorted.length === 1 ? "file" : "files"}
          {(() => {
            const total = filteredAndSorted.reduce((sum, f) => sum + (f.est_tokens ?? 0), 0);
            return total > 0 ? ` · ~${formatTokens(total)} tok` : "";
          })()}
        </span>
        <div className="flex items-center gap-2">
          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortBy)}
            className="bg-transparent text-[11px] uppercase tracking-wider focus:outline-none cursor-pointer"
          >
            <option value="updated_at" className="bg-[var(--bg-primary)] text-[var(--text-primary)]">updated</option>
            <option value="created_at" className="bg-[var(--bg-primary)] text-[var(--text-primary)]">created</option>
            <option value="name" className="bg-[var(--bg-primary)] text-[var(--text-primary)]">name</option>
          </select>
        </div>
      </div>
      {selectedSection && (
        <FileListFilter value={filter} onChange={setFilter} />
      )}

      {(() => {
        // Intersect selection with the visible set so the badge count and
        // download URL never include files no longer shown after a filter
        // or sort change.
        const visibleIds = new Set(filteredAndSorted.map((f) => f.id));
        const visibleSelected = [...selectedIds].filter((id) => visibleIds.has(id));
        // /api/export/zip now requires `scope` (kb | <projectId>) to avoid
        // cross-project read-anything via file_ids. Mirror the current pane.
        const scope = selectedProject ? String(selectedProject.id) : "kb";
        const handleBulkDelete = async () => {
          if (visibleSelected.length === 0 || bulkDeleting) return;
          setBulkDeleting(true);
          // Sequential to keep ordering predictable in the dev log and to
          // avoid contending on the same git lock from many parallel DELETEs.
          const failures: Array<{ id: number; error: string }> = [];
          for (const id of visibleSelected) {
            try {
              const res = await fetch(`/api/files/${id}`, { method: "DELETE" });
              if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                failures.push({ id, error: body?.error ?? `HTTP ${res.status}` });
              }
            } catch (e: any) {
              failures.push({ id, error: e?.message ?? "Network error" });
            }
          }
          setBulkDeleting(false);
          setBulkConfirmOpen(false);
          setSelectedIds(new Set());
          // Refresh the list either way; the user can see what's left.
          onRefresh();
          const okCount = visibleSelected.length - failures.length;
          if (failures.length > 0) {
            console.error("[bulk-delete] failures:", failures);
            if (okCount > 0) toast.success(`Deleted ${okCount} file(s)`);
            toast.error(
              `${failures.length} file(s) failed to delete: ` +
              failures.slice(0, 5).map((f) => `#${f.id} (${f.error})`).join(", ") +
              (failures.length > 5 ? `, …and ${failures.length - 5} more (see console)` : ""),
            );
          } else {
            toast.success(`Deleted ${okCount} file(s)`);
          }
        };
        return (
      <div className="flex-1 overflow-y-auto">
        {selectMode && visibleSelected.length > 0 && (
          <div className="sticky top-0 z-10 px-3 py-2 bg-[var(--bg-secondary)] border-b border-amber-accent/40 flex items-center justify-between gap-2 text-[11px]">
            <span className="whitespace-nowrap shrink-0">{visibleSelected.length} selected</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={`/api/export/zip?file_ids=${visibleSelected.join(",")}&scope=${scope}`}
                download
                className="px-2 py-1 bg-amber-accent text-black font-bold rounded whitespace-nowrap leading-none"
                title="Download selected files as ZIP"
              >
                ZIP
              </a>
              <button
                type="button"
                onClick={() => setBulkConfirmOpen(true)}
                disabled={bulkDeleting}
                className={`px-2 py-1 bg-[var(--danger)] text-white font-bold rounded whitespace-nowrap leading-none ${bulkDeleting ? "opacity-50" : "hover:bg-[color-mix(in_srgb,var(--danger)_85%,black)]"}`}
                title={`Delete ${visibleSelected.length} selected file(s)`}
              >
                {bulkDeleting ? "…" : "Delete"}
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="px-2 py-1 border border-[var(--border)] rounded whitespace-nowrap leading-none hover:bg-[var(--bg-tertiary)]"
                title="Clear selection"
              >
                Clear
              </button>
            </div>
          </div>
        )}
        <ConfirmDialog
          open={bulkConfirmOpen}
          onClose={() => setBulkConfirmOpen(false)}
          onConfirm={handleBulkDelete}
          title={`Delete ${visibleSelected.length} file${visibleSelected.length === 1 ? "" : "s"}?`}
          message="Knowledge Base files will be removed from disk and the deletion will be committed to git (recoverable via Time Travel). Project files are only un-indexed; the source file on disk is left intact."
          confirmLabel={`Delete ${visibleSelected.length} file${visibleSelected.length === 1 ? "" : "s"}`}
          destructive
          loading={bulkDeleting}
        />
        {filteredAndSorted.length > 0 ? (
          <>
            {filteredAndSorted.slice(0, visibleLimit).map((file) => (
              <FileItem
                key={file.id}
                id={file.id}
                title={file.title}
                updatedAt={file.updated_at}
                active={file.id === selectedFileId}
                onClick={() => onSelectFile(file.id)}
                estTokens={file.est_tokens}
                favorite={file.favorite}
                onToggleFavorite={onToggleFavorite}
                onDelete={onDeleteFile ? () => setPendingDeleteFile({ id: file.id, title: file.title }) : undefined}
                tags={file.tags ?? undefined}
                contentClass={file.content_class ?? null}
                selectMode={selectMode}
                selected={selectedIds.has(file.id)}
                onToggleSelect={() => {
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(file.id)) next.delete(file.id);
                    else next.add(file.id);
                    return next;
                  });
                }}
              />
            ))}
            {filteredAndSorted.length > visibleLimit && (
              <div className="p-3 flex justify-center border-b border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + FILE_LIST_PAGE_SIZE)}
                  className="btn btn-sm text-xs w-full"
                >
                  Show more ({filteredAndSorted.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </>
        ) : loading || (selectedSection === "projects" && !selectedProject) ? (
          <div aria-label="Loading files" role="status">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-3 py-2 border-b border-[var(--bg-tertiary)]">
                <div className="skeleton h-3.5" style={{ width: `${60 + ((i * 13) % 30)}%` }} />
                <div className="skeleton h-2.5 mt-2" style={{ width: `${30 + ((i * 7) % 20)}%` }} />
              </div>
            ))}
          </div>
        ) : !selectedSection ? (
          <EmptyState
            icon={<FolderOpen className="w-16 h-16 opacity-30 dark-icon" aria-hidden />}
            title="No Selection"
            hint="Please select a project or the Knowledge Base from the sidebar to view files."
          />
        ) : (
          <EmptyState
            icon={<FolderOpen className="w-16 h-16 opacity-30 dark-icon" aria-hidden />}
            title="Folder is empty"
            hint="This folder doesn't contain any indexed context files."
            action={
              selectedSection === "knowledge" &&
              selectedFolder &&
              !isRootKnowledgeFolder(selectedFolder) &&
              onDeleteFolder ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="h-px w-16 bg-[var(--border)]" />
                  <button
                    onClick={onDeleteFolder}
                    className="btn btn-md btn-outline btn-destructive"
                  >
                    Delete this folder
                  </button>
                  <p className="text-[11px] text-[var(--muted)]">Permanent action</p>
                </div>
              ) : undefined
            }
          />
        )}
      </div>
        );
      })()}
      <UploadFilesDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        projects={projects ?? []}
        defaultProjectId={selectedSection === "projects" && selectedProject ? selectedProject.id : null}
        defaultFolder={selectedFolder ?? ""}
        onUploaded={() => {
          setUploadOpen(false);
          onUploaded?.();
        }}
        showJournal={showJournal}
      />
      <ClipUrlDialog
        open={clipDialogOpen}
        onClose={() => setClipDialogOpen(false)}
        onClipped={() => { onRefresh(); }}
      />
      {selectedProject && (
        <OnboardModal
          isOpen={onboardOpen}
          onClose={() => setOnboardOpen(false)}
          projectId={selectedProject.id}
          projectName={selectedProject.name}
          onOnboarded={() => { (onOnboarded ?? onRefresh)(); }}
        />
      )}
      <DeleteConfirmDialog
        open={pendingDeleteFile !== null}
        title={pendingDeleteFile?.title ?? ""}
        onClose={() => { if (!deletingFile) setPendingDeleteFile(null); }}
        loading={deletingFile}
        onConfirm={async () => {
          if (!pendingDeleteFile || !onDeleteFile) return;
          setDeletingFile(true);
          try {
            await onDeleteFile(pendingDeleteFile.id);
            setPendingDeleteFile(null);
          } finally {
            setDeletingFile(false);
          }
        }}
      />
    </div>
  );
}

function formatRelative(iso?: string): string {
  if (!iso) return "";
  const ts = new Date(iso).getTime();
  if (!isFinite(ts)) return iso;
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

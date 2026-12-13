"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  AlertTriangle,
  Check,
  Columns2,
  Copy,
  Eye,
  FoldHorizontal,
  History as HistoryIcon,
  ListTree,
  Maximize2,
  Minimize2,
  Moon,
  Pencil,
  Search,
  Sun,
  UnfoldHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { MarkdownViewer, extractMarkdownHeadings, slugifyHeading } from "./markdown-viewer";
import { MermaidViewer } from "./mermaid-viewer";
import { HtmlViewer } from "./html-viewer";
import { HtmlEditor } from "./html-editor";
import { MarkdownEditor } from "./markdown-editor";
import { ProfileEditor } from "./profile-editor";
import { WelcomeBanner, type WelcomeRecentFile } from "./welcome-banner";
import { BacklinksPanel } from "./backlinks-panel";
import { DeleteConfirmDialog } from "./delete-confirm-dialog";
import { GitErrorDialog } from "./git-error-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";

const TrashIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M3 6h18" />
    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
  </svg>
);

const DownloadIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

function downloadBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

interface File {
  id: number;
  gid?: string | null;
  project_id: number | null;
  title: string;
  content: string;
  path: string;
  storage_type: "db" | "git";
  content_class: "dictionary" | "note" | "journal" | "project" | null;
  tags: string[];
  favorite: boolean;
  folder: string | null;
  created_at: string;
  updated_at: string;
  git_warning?: string;
}

const StarIcon = ({ filled, className }: { filled: boolean; className?: string }) => (
  <svg viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
);

interface ContentPaneProps {
  fileId: number | null;
  onDelete: (id: number) => Promise<void>;
  onChanged?: () => void;
  onDirtyChange?: (key: string, dirty: boolean) => void;
  onNavigateToFile?: (id: number) => void;
  allTags?: Array<{ id: number; name: string; count: number }>;
  onSelectTag?: (tag: string) => void;
  focusMode?: boolean;
  onToggleFocus?: () => void;
  recentFiles?: WelcomeRecentFile[];
  onNewFile?: () => void;
  onOpenProfile?: () => void;
  onSearch?: () => void;
  unresolvedConflicts?: number;
  externalFavorite?: boolean;
  welcomeRefreshKey?: number;
  scrollToSection?: { fileId: number; heading: string; nonce: number } | null;
}

interface LoadError {
  kind: "disk_missing" | "row_missing" | "read_failed" | "http" | "network";
  message: string;
  status?: number;
  path?: string;
}

type PaneMode = "view" | "edit" | "split" | "history";

const CONTENT_WIDTH_STORAGE_KEY = "kontexta:content-width:v1";

export function ContentPane({
  fileId,
  onDelete,
  onChanged,
  onDirtyChange,
  onNavigateToFile,
  allTags = [],
  onSelectTag,
  focusMode = false,
  onToggleFocus,
  recentFiles = [],
  onNewFile,
  onOpenProfile,
  onSearch,
  unresolvedConflicts = 0,
  externalFavorite,
  welcomeRefreshKey = 0,
  scrollToSection = null,
}: ContentPaneProps) {
  const { resolvedTheme } = useTheme();
  const [contentWidth, setContentWidth] = useState<"readable" | "full">("readable");
  useEffect(() => {
    try {
      const stored = localStorage.getItem(CONTENT_WIDTH_STORAGE_KEY);
      if (stored === "readable" || stored === "full") setContentWidth(stored);
    } catch {
      // storage unavailable: keep the readable default
    }
  }, []);
  const toggleContentWidth = () => {
    const next = contentWidth === "readable" ? "full" : "readable";
    setContentWidth(next);
    try {
      localStorage.setItem(CONTENT_WIDTH_STORAGE_KEY, next);
    } catch {
      // storage unavailable: the choice lasts for this session only
    }
  };
  const [htmlDark, setHtmlDark] = useState<boolean | null>(null);
  const reportDark = htmlDark ?? resolvedTheme !== "light";
  useEffect(() => {
    // an app theme change drops the manual report override so reports follow the app again
    setHtmlDark(null);
  }, [resolvedTheme]);
  const [file, setFile] = useState<File | null>(null);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [editing, setEditing] = useState(false);
  const [editorLayout, setEditorLayout] = useState<"edit" | "split">("edit");
  const [viewHistory, setViewHistory] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [fetchingHistory, setFetchingHistory] = useState(false);
  const [diffByHash, setDiffByHash] = useState<Record<string, { loading: boolean; diff?: string; error?: string }>>({});
  const [expandedDiffHash, setExpandedDiffHash] = useState<string | null>(null);
  const [pendingModeSwitch, setPendingModeSwitch] = useState<"view" | "history" | null>(null);

  const [editContent, setEditContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [gitErrorOpen, setGitErrorOpen] = useState(false);
  const [gitErrorTitle, setGitErrorTitle] = useState("");
  const [gitErrorBody, setGitErrorBody] = useState("");
  const [gitErrorDetail, setGitErrorDetail] = useState<string | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [removingOrphan, setRemovingOrphan] = useState(false);
  const [editHtmlOpen, setEditHtmlOpen] = useState(false);

  const [tagDraft, setTagDraft] = useState("");
  const [tagFocused, setTagFocused] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const tocRef = useRef<HTMLDivElement>(null);
  const viewerScrollRef = useRef<HTMLDivElement>(null);
  const copiedIdTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    setCopiedId(false);
    return () => {
      if (copiedIdTimeoutRef.current) clearTimeout(copiedIdTimeoutRef.current);
    };
  }, [fileId]);

  const handleCopyFileId = async () => {
    if (!file) return;
    const label = `#${file.id}`;
    try {
      await navigator.clipboard?.writeText(label);
      setCopiedId(true);
      toast.success(`Copied ${label}`);
      if (copiedIdTimeoutRef.current) clearTimeout(copiedIdTimeoutRef.current);
      copiedIdTimeoutRef.current = setTimeout(() => setCopiedId(false), 1500);
    } catch {
      toast.error("Clipboard unavailable");
    }
  };

  useEffect(() => {
    if (externalFavorite === undefined) return;
    setFile((prev) => (prev && prev.favorite !== externalFavorite ? { ...prev, favorite: externalFavorite } : prev));
  }, [externalFavorite]);

  const baseFilename = () => (file?.title || "untitled").replace(/\.(md|mmd|html)$/i, "");

  const handleExportMarkdown = () => {
    if (!file) return;
    downloadBlob(file.content, `${baseFilename()}.md`, "text/markdown");
    toast.success("Exported Markdown");
  };

  const handleExportText = async () => {
    if (!file) return;
    const [
      { unified },
      { default: remarkParse },
      { default: remarkGfm },
      { default: remarkStringify },
      { default: stripMarkdown },
    ] = await Promise.all([
      import("unified"),
      import("remark-parse"),
      import("remark-gfm"),
      import("remark-stringify"),
      import("strip-markdown"),
    ]);
    const result = await unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(stripMarkdown, { keep: ["code", "inlineCode", "table", "tableCell"] })
      .use(remarkStringify)
      .process(file.content);
    downloadBlob(String(result), `${baseFilename()}.txt`, "text/plain");
    toast.success("Exported text");
  };

  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const isHtmlFile = !!file?.path.endsWith(".html");
  const isMermaidFile = !!file?.path.endsWith(".mmd");
  const isMarkdownFile = !!file && !isHtmlFile && !isMermaidFile;

  const downloadFromEndpoint = async (
    endpoint: string,
    fallbackName: string,
    kindLabel: string,
    setBusy: (b: boolean) => void,
    fetchInit?: RequestInit,
  ) => {
    setBusy(true);
    const toastId = toast.loading(`Generating ${kindLabel}…`);
    try {
      const res = await fetch(endpoint, fetchInit);
      if (!res.ok) {
        const text = await res.text();
        let message = `Failed to export ${kindLabel} (HTTP ${res.status})`;
        try {
          const parsed = JSON.parse(text);
          if (parsed?.error) message = parsed.error;
        } catch {
          console.error(`[export-${kindLabel}] non-JSON error response:`, text);
        }
        toast.error(message, { id: toastId });
        return;
      }
      const disposition = res.headers.get("content-disposition") || "";
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? fallbackName;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${kindLabel}`, { id: toastId });
    } catch (err) {
      console.error(`[export-${kindLabel}] request failed:`, err);
      toast.error(`Failed to export ${kindLabel}. Check the browser console for details.`, { id: toastId });
    } finally {
      setBusy(false);
    }
  };

  const handleExportPdf = async () => {
    if (!file) return;
    if (isHtmlFile) {
      await downloadFromEndpoint(`/api/files/${file.id}/export-html?format=pdf`, `${baseFilename()}.pdf`, "PDF", setExportingPdf);
      return;
    }

    const activeTheme = resolvedTheme === "dark" ? "dark" : "light";
    setExportingPdf(true);
    let mermaidImages: Record<string, string> = {};
    try {
      const { renderMermaidBlocksForPdf } = await import("@/lib/mermaid-export");
      mermaidImages = await renderMermaidBlocksForPdf(file.content ?? "", isMermaidFile, activeTheme);
    } catch {
      // Fallback to text/diagram card if client capture fails
    }

    await downloadFromEndpoint(
      `/api/files/${file.id}/export-pdf`,
      `${baseFilename()}.pdf`,
      "PDF",
      setExportingPdf,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: activeTheme, mermaidImages }),
      },
    );
  };

  const handleExportPng = () => {
    if (!file) return;
    downloadFromEndpoint(`/api/files/${file.id}/export-html?format=png`, `${baseFilename()}.png`, "PNG", setExportingPng);
  };

  const handleRefresh = async () => {
    if (!fileId) return;
    setRefreshing(true);
    try {
      const response = await fetch(`/api/files/${fileId}`);
      if (response.ok) {
        const data = await response.json();
        setFile(data);
        setEditContent(data.content);
      } else {
        toast.error(`Failed to refresh file (HTTP ${response.status})`);
      }
    } catch (error: any) {
      toast.error(`Failed to refresh file: ${error?.message ?? "Network error"}`);
    } finally {
      setRefreshing(false);
    }
  };

  const fileIdRef = useRef<number | null>(fileId);
  useEffect(() => { fileIdRef.current = fileId; }, [fileId]);

  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => { onDirtyChangeRef.current = onDirtyChange; }, [onDirtyChange]);

  const [htmlEditorDirty, setHtmlEditorDirty] = useState(false);
  const isEditorDirty = editing && file != null && editContent !== file.content;

  useEffect(() => {
    const dirty = isEditorDirty || (editHtmlOpen && htmlEditorDirty);
    const key = `file:${fileId}`;
    onDirtyChangeRef.current?.(key, dirty);
    return () => onDirtyChangeRef.current?.(key, false);
  }, [fileId, isEditorDirty, editHtmlOpen, htmlEditorDirty]);
  const reportProfileDirty = useCallback((dirty: boolean) => onDirtyChangeRef.current?.("profile", dirty), []);

  useEffect(() => {
    if (!tocOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (tocRef.current && !tocRef.current.contains(e.target as Node)) {
        setTocOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [tocOpen]);

  useEffect(() => {
    if (fileId === null) {
      setFile(null);
      setLoadError(null);
      setEditing(false);
      setViewHistory(false);
      return;
    }

    setEditing(false);
    setViewHistory(false);
    setEditHtmlOpen(false);
    setExpandedDiffHash(null);
    setDiffByHash({});
    setTocOpen(false);
    setTagDraft("");

    const controller = new AbortController();
    const fetchFile = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const response = await fetch(`/api/files/${fileId}`, { signal: controller.signal });
        if (fileIdRef.current !== fileId) return;
        if (response.ok) {
          const data = await response.json();
          if (fileIdRef.current !== fileId) return;
          setFile(data);
          setEditContent(data.content);
        } else {
          let body: any = null;
          try { body = await response.json(); } catch {}
          if (fileIdRef.current !== fileId) return;
          setFile(null);
          setLoadError({
            kind: body?.kind ?? "http",
            message: body?.error ?? `Request failed with HTTP ${response.status}`,
            status: response.status,
            path: body?.path,
          });
        }
      } catch (error: any) {
        if (error?.name === "AbortError") return;
        console.error("Failed to fetch file:", error);
        if (fileIdRef.current !== fileId) return;
        setFile(null);
        setLoadError({
          kind: "network",
          message: error?.message ?? "Network error",
        });
      } finally {
        if (fileIdRef.current === fileId) setLoading(false);
      }
    };

    fetchFile();
    setViewHistory(false);
    return () => controller.abort();
  }, [fileId]);

  const headings = useMemo(
    () => (!isMarkdownFile || !file?.content ? [] : extractMarkdownHeadings(file.content)),
    [isMarkdownFile, file?.content],
  );

  const scrollToHeading = useCallback((id: string) => {
    setTocOpen(false);
    const container = viewerScrollRef.current;
    const target = container
      ? Array.from(container.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]")).find(
          (el) => el.id === id,
        )
      : document.getElementById(id);
    if (!target) return;

    if (container && container.scrollHeight > container.clientHeight) {
      const top = Math.max(
        0,
        container.scrollTop + (target.getBoundingClientRect().top - container.getBoundingClientRect().top) - 24,
      );
      if (typeof container.scrollTo === "function") {
        container.scrollTo({ top, behavior: "smooth" });
      } else {
        container.scrollTop = top;
      }
      return;
    }

    target.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, []);

  const lastScrolledNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !scrollToSection ||
      loading ||
      editing ||
      !isMarkdownFile ||
      !file ||
      file.id !== scrollToSection.fileId ||
      lastScrolledNonceRef.current === scrollToSection.nonce
    ) {
      return;
    }
    if (viewHistory) {
      setViewHistory(false);
      return;
    }
    const targetHeading = scrollToSection.heading.trim();
    if (!targetHeading) return;
    lastScrolledNonceRef.current = scrollToSection.nonce;

    const rafId = requestAnimationFrame(() => {
      const container = viewerScrollRef.current;
      const headingEls = container
        ? Array.from(container.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]"))
        : [];
      const targetSlug = slugifyHeading(targetHeading);
      const targetLower = targetHeading.toLowerCase();
      const match = headingEls.find(
        (el) => el.id === targetSlug || el.textContent?.trim().toLowerCase() === targetLower,
      );
      if (match?.id) {
        scrollToHeading(match.id);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [scrollToSection, file, loading, editing, viewHistory, isMarkdownFile, scrollToHeading]);

  const tagSuggestions = useMemo(() => {
    if (!file) return [];
    const existing = new Set(file.tags ?? []);
    const q = tagDraft.trim().toLowerCase();
    return allTags
      .filter((t) => !existing.has(t.name) && (!q || t.name.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [allTags, file, tagDraft]);

  const [changingKind, setChangingKind] = useState(false);
  const handleChangeKind = async (kind: "dictionary" | "note") => {
    if (!file || changingKind) return;
    if (file.content_class === kind) return;
    setChangingKind(true);
    try {
      const res = await fetch(`/api/files/${file.id}/move`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        toast.error(body?.error ?? `Move failed: HTTP ${res.status}`);
        return;
      }
      const updated = await res.json();
      setFile((prev) => (prev ? { ...prev, path: updated.path, content_class: updated.content_class ?? null } : prev));
      onChanged?.();
      toast.success(`Moved to ${kind === "dictionary" ? "dictionary" : "notes"}`);
    } catch (e: any) {
      toast.error(`Move failed: ${e?.message ?? "network error"}`);
    } finally {
      setChangingKind(false);
    }
  };

  const handleRemoveOrphanFromIndex = async () => {
    if (fileId == null) return;
    setRemovingOrphan(true);
    try {
      const res = await fetch(`/api/files/${fileId}`, { method: "DELETE" });
      if (res.ok) {
        setLoadError(null);
        setFile(null);
        onDelete(fileId).catch((e) => console.error("onDelete after orphan remove failed:", e));
        onChanged?.();
      } else {
        const body = await res.json().catch(() => ({}));
        setLoadError({
          kind: "http",
          message: body?.error ?? `Remove failed: HTTP ${res.status}`,
          status: res.status,
        });
      }
    } catch (e: any) {
      setLoadError({
        kind: "network",
        message: e?.message ?? "Network error while removing orphan row",
      });
    } finally {
      setRemovingOrphan(false);
    }
  };

  const fetchHistory = async () => {
    if (!fileId) return;
    const issuedFor = fileId;
    setFetchingHistory(true);
    setExpandedDiffHash(null);
    setDiffByHash({});
    try {
      const response = await fetch(`/api/files/${fileId}/history`);
      if (response.ok) {
        const data = await response.json();
        if (fileIdRef.current !== issuedFor) return;
        setHistory(data);
      }
    } catch (error) {
      console.error("Failed to fetch history:", error);
    } finally {
      if (fileIdRef.current === issuedFor) setFetchingHistory(false);
    }
  };

  const toggleDiffPreview = async (hash: string) => {
    if (!fileId) return;
    if (expandedDiffHash === hash) {
      setExpandedDiffHash(null);
      return;
    }
    const issuedFor = fileId;
    setExpandedDiffHash(hash);
    if (diffByHash[hash]?.diff !== undefined || diffByHash[hash]?.loading) return;
    setDiffByHash((prev) => ({ ...prev, [hash]: { loading: true } }));
    try {
      const res = await fetch(`/api/files/${issuedFor}/history/diff?hash=${encodeURIComponent(hash)}`);
      const data = await res.json().catch(() => ({}));
      if (fileIdRef.current !== issuedFor) return;
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setDiffByHash((prev) => ({ ...prev, [hash]: { loading: false, diff: data.diff ?? "" } }));
    } catch (e: any) {
      if (fileIdRef.current !== issuedFor) return;
      setDiffByHash((prev) => ({
        ...prev,
        [hash]: { loading: false, error: e?.message ?? "Failed to load diff" },
      }));
    }
  };

  const handleRestore = async (hash: string) => {
    if (!fileId) return;
    const issuedFor = fileId;
    try {
      const response = await fetch(`/api/files/${fileId}/history/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hash }),
      });
      if (response.ok) {
        const data = await response.json();
        if (fileIdRef.current !== issuedFor) return;
        setFile((prev) => (prev && prev.id === issuedFor ? { ...prev, content: data.content } : prev));
        setEditContent(data.content);
        setViewHistory(false);
        setExpandedDiffHash(null);
        setDiffByHash({});
        toast.success("Restored from history");
      } else {
        const body = await response.json().catch(() => ({}));
        toast.error(body?.error || "Failed to restore version");
      }
    } catch (error: any) {
      toast.error(`Failed to restore version: ${error?.message ?? "Network error"}`);
    }
  };

  const handleEdit = (layout: "edit" | "split" = "edit") => {
    setEditorLayout(layout);
    setViewHistory(false);
    if (!editing) {
      setEditContent(file?.content || "");
      setEditing(true);
    }
  };

  const handleCancel = () => {
    setEditing(false);
    setEditContent(file?.content || "");
  };

  const applyModeSwitch = (target: "view" | "history") => {
    setEditing(false);
    setEditContent(file?.content || "");
    setViewHistory(target === "history");
    if (target === "history") void fetchHistory();
  };

  const requestMode = (mode: PaneMode) => {
    if (mode === "edit" || mode === "split") {
      handleEdit(mode);
      return;
    }
    if (isEditorDirty) {
      setPendingModeSwitch(mode);
      return;
    }
    applyModeSwitch(mode);
  };

  const handleSave = async () => {
    if (!file || savingRef.current) return;
    const savingFileId = file.id;
    savingRef.current = true;

    try {
      setSaving(true);
      const response = await fetch(`/api/files/${savingFileId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: editContent,
          expected_updated_at: file.updated_at,
        }),
      });

      if (response.ok) {
        const updatedFile = await response.json();
        if (fileIdRef.current !== savingFileId) {
          if (updatedFile.git_warning) {
            console.warn(`[kontexta] git_warning for stale file ${savingFileId}:`, updatedFile.git_warning);
          }
          return;
        }
        setFile(updatedFile);
        setEditing(false);
        setExpandedDiffHash(null);
        setDiffByHash({});
        toast.success("Saved");
        if (updatedFile.git_warning) {
          setGitErrorTitle("Git commit failed");
          setGitErrorBody("Your changes were saved to the database, but Kontexta could not create a Git history entry for this file.");
          setGitErrorDetail(updatedFile.git_warning);
          setGitErrorOpen(true);
        }
      } else if (response.status === 409) {
        let serverContent: string | undefined;
        let serverUpdatedAt: string | undefined;
        try {
          const data = await response.json();
          serverContent = data?.current?.content;
          serverUpdatedAt = data?.current?.updated_at;
        } catch {}
        if (fileIdRef.current === savingFileId) {
          if (serverContent !== undefined && serverUpdatedAt !== undefined) {
            setFile((prev) => prev ? { ...prev, content: serverContent!, updated_at: serverUpdatedAt! } : prev);
          }
          setGitErrorTitle("File changed on disk");
          setGitErrorBody(
            "This file was NOT saved. It was modified elsewhere since you opened it. Disk content has been reloaded below; your edits are still in the editor. Click Save again to overwrite with your edits."
          );
          setGitErrorDetail(undefined);
          setGitErrorOpen(true);
        }
      } else {
        let msg = `Save failed (${response.status})`;
        try { const data = await response.json(); if (data?.error) msg = data.error; } catch {}
        if (fileIdRef.current === savingFileId) {
          setGitErrorTitle("Save failed");
          setGitErrorBody("Your changes were NOT saved.");
          setGitErrorDetail(msg);
          setGitErrorOpen(true);
        }
      }
    } catch (error: any) {
      console.error("Failed to save file:", error);
      if (fileIdRef.current === savingFileId) {
        setGitErrorTitle("Save failed");
        setGitErrorBody("Your changes were NOT saved. A network error occurred.");
        setGitErrorDetail(error?.message ?? "Network error while saving");
        setGitErrorOpen(true);
      }
    } finally {
      savingRef.current = false;
      if (fileIdRef.current === savingFileId) setSaving(false);
    }
  };

  const addTag = async (rawTag: string) => {
    if (!file) return;
    const tag = rawTag.trim().toLowerCase().replace(/\s+/g, "-");
    if (!tag || file.tags.includes(tag)) {
      setTagDraft("");
      return;
    }
    const targetId = file.id;
    const original = file.tags;
    const next = [...original, tag];
    setFile((prev) => (prev && prev.id === targetId ? { ...prev, tags: next } : prev));
    setTagDraft("");
    try {
      const res = await fetch(`/api/files/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tags: next }),
      });
      if (!res.ok) throw new Error("PATCH failed");
      onChanged?.();
    } catch (err: any) {
      setFile((prev) => (prev && prev.id === targetId ? { ...prev, tags: original } : prev));
      toast.error(`Failed to add tag: ${err?.message ?? "Network error"}`);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!file) return;
    setDeleting(true);
    try {
      await onDelete(file.id);
      setFile(null);
      setDeleteDialogOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  if (!fileId) {
    return (
      <WelcomeBanner
        key={welcomeRefreshKey}
        recentFiles={recentFiles}
        onSelectFile={onNavigateToFile}
        onNewFile={onNewFile}
        onOpenProfile={onOpenProfile}
        onSearch={onSearch}
        unresolvedConflicts={unresolvedConflicts}
      />
    );
  }

  if (loading) {
    return (
      <div className="h-full flex flex-col animate-fade-in">
        <div className="border-b border-[var(--border)] px-6 py-4">
          <div className="skeleton h-6 w-48 mb-2" />
          <div className="skeleton h-4 w-32" />
        </div>
        <div className="flex-1 p-6 space-y-4">
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-5/6" />
          <div className="skeleton h-4 w-4/6" />
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-3/4" />
        </div>
      </div>
    );
  }

  if (!file) {
    if (loadError?.kind === "disk_missing") {
      return (
        <div className="h-full flex flex-col items-center justify-center text-[var(--text-secondary)] gap-4 animate-fade-in p-8">
          <AlertTriangle className="w-16 h-16 opacity-40 dark-icon" aria-hidden />
          <div className="text-center max-w-lg">
            <p className="text-lg font-bold text-[var(--text-primary)]">File is missing on disk</p>
            <p className="text-sm font-medium text-[var(--text-secondary)] mt-2">
              The index still has a row for this file, but the file at the path below no longer exists.
              This usually happens when the file was deleted while the watcher wasn&apos;t running.
            </p>
            {loadError.path && (
              <pre className="mt-3 p-2 bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-xs overflow-x-auto rounded">
                {loadError.path}
              </pre>
            )}
            <button
              type="button"
              className="btn btn-sm btn-primary mt-4"
              onClick={handleRemoveOrphanFromIndex}
              disabled={removingOrphan}
            >
              {removingOrphan ? "Removing…" : "Remove from index"}
            </button>
          </div>
        </div>
      );
    }
    if (loadError) {
      return (
        <div className="h-full flex flex-col items-center justify-center text-[var(--text-secondary)] gap-3 animate-fade-in p-8">
          <AlertTriangle className="w-16 h-16 opacity-40 dark-icon" aria-hidden />
          <div className="text-center max-w-lg">
            <p className="text-lg font-bold text-[var(--text-primary)]">
              Failed to load file{loadError.status ? ` (HTTP ${loadError.status})` : ""}
            </p>
            <p className="text-sm font-medium text-[var(--text-secondary)] mt-2 break-words">
              {loadError.message}
            </p>
          </div>
        </div>
      );
    }
    return (
      <div className="h-full flex flex-col items-center justify-center animate-fade-in">
        <EmptyState
          icon={<Search className="w-16 h-16 opacity-40 dark-icon" aria-hidden />}
          title="File not found"
          hint="This file may have been moved or deleted"
        />
      </div>
    );
  }

  const posixPath = file.path.replace(/\\/g, "/");
  const isKbProfile = file.project_id === null && /(^|\/)knowledge\/profile\.md$/.test(posixPath);
  if (isKbProfile) {
    return (
      <div key={fileId} className="h-full flex flex-col">
        <ProfileEditor onDirtyChange={reportProfileDirty} onChanged={onChanged} />
      </div>
    );
  }

  const inPublishFolder = file.project_id === null && /\/knowledge\/(html|knowledge)\/publish\//.test(posixPath);
  const canEditInline = !isHtmlFile && !inPublishFolder;
  const currentMode: PaneMode = editing ? editorLayout : viewHistory ? "history" : "view";

  const modes: Array<{ id: PaneMode; label: string; icon: React.ReactNode }> = [
    { id: "view", label: "Read", icon: <Eye className="w-3.5 h-3.5" aria-hidden /> },
    ...(canEditInline
      ? [
          { id: "edit" as const, label: "Edit", icon: <Pencil className="w-3.5 h-3.5" aria-hidden /> },
          ...(!isMermaidFile
            ? [{ id: "split" as const, label: "Split", icon: <Columns2 className="w-3.5 h-3.5" aria-hidden /> }]
            : []),
        ]
      : []),
    { id: "history", label: "History", icon: <HistoryIcon className="w-3.5 h-3.5" aria-hidden /> },
  ];

  return (
    <div key={fileId} className="h-full flex flex-col animate-fade-in">
      <div className="min-h-11 px-4 py-1.5 border-b border-[var(--border)] flex flex-wrap items-center gap-2.5 text-[13px] sticky top-0 bg-[var(--bg-primary)]/95 backdrop-blur-md z-10">
        <div
          role="tablist"
          aria-label="Document view mode"
          className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/70 p-0.5 gap-0.5"
        >
          {modes.map((m) => {
            const active = currentMode === m.id;
            const showDot = (m.id === "edit" || m.id === "split") && isEditorDirty;
            return (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => requestMode(m.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                  active
                    ? "bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-sm font-semibold"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {m.icon}
                <span>{m.label}</span>
                {showDot && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] bp-keep-round" title="Unsaved changes" />
                )}
              </button>
            );
          })}
        </div>

        {inPublishFolder && (
          <span
            className="inline-flex items-center px-2 py-0.5 rounded-md bg-[var(--accent-soft)] border border-[var(--border-strong)] text-[10px] text-[var(--text-primary)] uppercase tracking-wider font-bold"
            title="Regenerated on publish"
          >
            Read-only
          </span>
        )}

        {file.project_id === null && /\/knowledge\/knowledge\/(dictionary|notes|urlclips)\//.test(posixPath) && (
          <div
            className={`inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-[10px] transition-opacity bp-keep-round ${changingKind ? "opacity-60" : ""}`}
            role="group"
            aria-label="Content class"
          >
            <button
              type="button"
              onClick={() => handleChangeKind("dictionary")}
              disabled={changingKind || file.content_class === "dictionary"}
              aria-pressed={file.content_class === "dictionary"}
              className={`px-2.5 py-0.5 rounded-full uppercase tracking-wider font-bold transition-all bp-keep-round ${
                file.content_class === "dictionary"
                  ? "bg-amber-accent text-[var(--bg-primary)] cursor-default"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              }`}
              title="Authoritative: trusted over notes on conflict"
            >
              Dictionary
            </button>
            <button
              type="button"
              onClick={() => handleChangeKind("note")}
              disabled={changingKind || file.content_class === "note"}
              aria-pressed={file.content_class === "note"}
              className={`px-2.5 py-0.5 rounded-full uppercase tracking-wider font-bold transition-all bp-keep-round ${
                file.content_class === "note"
                  ? "bg-amber-accent text-[var(--bg-primary)] cursor-default"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              }`}
              title="Informational"
            >
              Note
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handleCopyFileId}
          data-testid="viewer-file-id"
          aria-label={`Copy file ID #${file.id}`}
          title={
            file.gid
              ? `File ID #${file.id} (GID: ${file.gid}) - click to copy #${file.id}`
              : `File ID #${file.id} - click to copy`
          }
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)]/70 font-mono text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--border-strong)] transition-colors"
        >
          <span>#{file.id}</span>
          {copiedId ? (
            <Check className="w-3 h-3 text-emerald-500" aria-hidden />
          ) : (
            <Copy className="w-3 h-3 opacity-60" aria-hidden />
          )}
        </button>

        <div className="ml-auto flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
          {editing ? (
            <>
              <button
                type="button"
                onClick={handleCancel}
                disabled={saving}
                className="btn btn-sm btn-outline"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="btn btn-sm btn-primary"
                title="Save changes (Ctrl/Cmd+S)"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </>
          ) : (
            <>
              <span className="hidden sm:inline font-mono text-[11px] text-[var(--text-tertiary)] mr-1">
                {file?.updated_at && `edited ${formatRelative(file.updated_at)}`}
                {file?.content && (
                  <>
                    {" · "}
                    <span title={`~${Math.max(1, Math.ceil(file.content.length / 4)).toLocaleString()} tokens (heuristic: chars/4)`}>
                      ~{formatTokens(Math.max(1, Math.ceil(file.content.length / 4)))} tok
                    </span>
                  </>
                )}
              </span>

              {headings.length >= 2 && !viewHistory && (
                <div className="relative" ref={tocRef}>
                  <button
                    type="button"
                    onClick={() => setTocOpen((v) => !v)}
                    className={`btn btn-icon-sm ${tocOpen ? "bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                    aria-label="Table of contents"
                    title="Document outline"
                  >
                    <ListTree className="w-4 h-4" aria-hidden />
                  </button>
                  {tocOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-64 max-h-72 overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] shadow-xl p-1.5 z-40 animate-scale-in">
                      <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">
                        Outline
                      </div>
                      {headings.map((h, i) => (
                        <button
                          key={`${h.id}-${i}`}
                          type="button"
                          onClick={() => scrollToHeading(h.id)}
                          style={{ paddingLeft: `${(h.level - 1) * 10 + 10}px` }}
                          className="w-full text-left py-1.5 pr-2.5 rounded-md text-xs text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] truncate transition-colors"
                        >
                          {h.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isHtmlFile && !viewHistory && (
                <button
                  type="button"
                  onClick={() => setHtmlDark(!reportDark)}
                  className="btn btn-icon-sm"
                  aria-label={reportDark ? "Show original" : "Darken report"}
                  title={reportDark ? "Show original" : "Darken report"}
                >
                  {reportDark ? <Sun className="w-4 h-4" aria-hidden /> : <Moon className="w-4 h-4" aria-hidden />}
                </button>
              )}

              {(isMarkdownFile || isHtmlFile) && !viewHistory && (
                <button
                  type="button"
                  onClick={toggleContentWidth}
                  className="hidden md:inline-flex btn btn-icon-sm"
                  aria-label={contentWidth === "readable" ? "Full width" : "Readable width"}
                  title={contentWidth === "readable" ? "Full width" : "Readable width"}
                >
                  {contentWidth === "readable" ? <UnfoldHorizontal className="w-4 h-4" aria-hidden /> : <FoldHorizontal className="w-4 h-4" aria-hidden />}
                </button>
              )}

              {onToggleFocus && (
                <button
                  type="button"
                  onClick={onToggleFocus}
                  className="hidden md:inline-flex btn btn-icon-sm"
                  aria-label={focusMode ? "Exit focus mode" : "Enter focus mode"}
                  title={focusMode ? "Exit focus mode (Ctrl/Cmd+\\)" : "Focus mode (Ctrl/Cmd+\\)"}
                >
                  {focusMode ? <Minimize2 className="w-4 h-4" aria-hidden /> : <Maximize2 className="w-4 h-4" aria-hidden />}
                </button>
              )}

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="btn btn-icon-sm"
                aria-label="Refresh file"
                title="Refresh file content"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}>
                  <path d="M21 2v6h-6"></path>
                  <path d="M3 12a9 9 0 0 1 15-6.7L21 8"></path>
                  <path d="M3 22v-6h6"></path>
                  <path d="M21 12a9 9 0 0 1-15 6.7L3 16"></path>
                </svg>
              </button>

              {file.path.endsWith(".html") && !inPublishFolder && (
                <button
                  type="button"
                  onClick={() => setEditHtmlOpen(true)}
                  className="btn btn-icon-sm"
                  aria-label="Edit HTML source"
                  title="Edit HTML source"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
                    <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                  </svg>
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  if (!file) return;
                  const next = !file.favorite;
                  setFile({ ...file, favorite: next });
                  try {
                    const res = await fetch(`/api/files/${file.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ favorite: next }),
                    });
                    if (!res.ok) throw new Error("PATCH failed");
                    onChanged?.();
                  } catch (e: any) {
                    setFile({ ...file, favorite: !next });
                    toast.error(`Failed to update favorite: ${e?.message ?? "Network error"}`);
                  }
                }}
                className="btn btn-icon-sm"
                aria-label={file?.favorite ? "Unfavorite" : "Favorite"}
                title={file?.favorite ? "Remove from favorites" : "Add to favorites"}
              >
                <StarIcon
                  filled={!!file?.favorite}
                  className={`w-4 h-4 ${file?.favorite ? "text-amber-accent" : "opacity-70"}`}
                />
              </button>

              <DropdownMenu
                trigger={
                  <button
                    type="button"
                    disabled={exportingPdf || exportingPng}
                    className="btn btn-icon-sm"
                    aria-label="Export file"
                    title={exportingPdf ? "Generating PDF…" : exportingPng ? "Generating PNG…" : "Export file"}
                  >
                    <DownloadIcon className={`w-4 h-4 ${exportingPdf || exportingPng ? "animate-pulse" : ""}`} />
                  </button>
                }
                items={
                  isHtmlFile
                    ? [
                        { label: "PDF", onSelect: handleExportPdf },
                        { label: "PNG", onSelect: handleExportPng },
                      ]
                    : [
                        { label: "Markdown (.md)", onSelect: handleExportMarkdown },
                        { label: "Text (.txt)", onSelect: () => { handleExportText(); } },
                        { label: "PDF", onSelect: handleExportPdf },
                      ]
                }
              />

              <button
                type="button"
                onClick={() => setDeleteDialogOpen(true)}
                className="btn btn-icon-sm btn-destructive"
                aria-label="Delete file"
                title="Delete file"
              >
                <TrashIcon className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {!editing && !viewHistory && (
        <div className="px-4 py-2 border-b border-[var(--border)] flex flex-wrap items-center gap-2 text-[12px] bg-[var(--bg-secondary)]/25">
          <span className="text-[var(--text-tertiary)] uppercase tracking-wider text-[10px] font-bold">Tags</span>
          {(file?.tags ?? []).map((t) => (
            <span
              key={t}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--accent-soft)] border border-[var(--border-strong)] text-[var(--text-primary)]"
            >
              {onSelectTag ? (
                <button
                  type="button"
                  onClick={() => onSelectTag(t)}
                  className="hover:text-[var(--accent)] transition-colors"
                  title={`Filter files tagged "${t}"`}
                >
                  {t}
                </button>
              ) : (
                <span>{t}</span>
              )}
              <button
                type="button"
                aria-label={`Remove tag ${t}`}
                title={`Remove tag ${t}`}
                onClick={async () => {
                  if (!file) return;
                  const targetId = file.id;
                  const original = file.tags;
                  const next = original.filter((x) => x !== t);
                  setFile((prev) => (prev && prev.id === targetId ? { ...prev, tags: next } : prev));
                  try {
                    const res = await fetch(`/api/files/${targetId}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ tags: next }),
                    });
                    if (!res.ok) throw new Error("PATCH failed");
                    onChanged?.();
                  } catch (e: any) {
                    setFile((prev) => (prev && prev.id === targetId ? { ...prev, tags: original } : prev));
                    toast.error(`Failed to remove tag: ${e?.message ?? "Network error"}`);
                  }
                }}
                className="text-[var(--text-secondary)] hover:text-[var(--danger)] leading-none"
              >
                ×
              </button>
            </span>
          ))}
          <div className="relative">
            <input
              type="text"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onFocus={() => setTagFocused(true)}
              onBlur={() => setTimeout(() => setTagFocused(false), 150)}
              placeholder="+ add tag…"
              className="bg-transparent border-b border-transparent focus:border-[var(--accent)] outline-none px-1 py-0.5 w-28 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void addTag(tagDraft);
                }
              }}
            />
            {tagFocused && tagSuggestions.length > 0 && (
              <div className="absolute left-0 top-full mt-1 w-44 rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] shadow-xl py-1 z-30">
                {tagSuggestions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void addTag(s.name);
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--accent-soft)] flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{s.name}</span>
                    <span className="text-[10px] font-mono text-[var(--text-tertiary)]">{s.count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-hidden">
        {editing ? (
          <MarkdownEditor
            content={editContent}
            onChange={setEditContent}
            viewMode={editorLayout}
            onSave={() => { void handleSave(); }}
          />
        ) : viewHistory ? (
          <div className="h-full overflow-auto bg-[var(--bg-secondary)]/30 p-6">
            <div className="max-w-3xl mx-auto space-y-4">
              <h3 className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-widest mb-4">
                Version History (Time Travel)
              </h3>
              {fetchingHistory ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="skeleton h-20 w-full rounded-xl" />
                  ))}
                </div>
              ) : history.length === 0 ? (
                <div className="text-center py-12">
                  <p className="text-[var(--muted)]">No version history found for this file.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {history.map((commit) => {
                    const isExpanded = expandedDiffHash === commit.hash;
                    const diffState = diffByHash[commit.hash];
                    return (
                      <div
                        key={commit.hash}
                        className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl overflow-hidden shadow-sm hover:border-[var(--border-strong)] transition-colors"
                      >
                        <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                              {commit.message}
                            </p>
                            <div className="flex items-center gap-2.5 mt-1 text-[11px] text-[var(--text-secondary)]">
                              <span>{new Date(commit.date).toLocaleString()}</span>
                              <span className="opacity-40">•</span>
                              <span className="font-mono text-[var(--accent)]">{commit.hash.substring(0, 7)}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void toggleDiffPreview(commit.hash)}
                              className="btn btn-sm btn-outline"
                            >
                              {isExpanded ? "Hide diff" : "Preview diff"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRestore(commit.hash)}
                              className="btn btn-sm btn-primary"
                            >
                              Restore
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-[var(--border)] bg-[var(--bg-secondary)]/50 p-3 max-h-72 overflow-auto font-mono text-xs">
                            {diffState?.loading ? (
                              <div className="text-[var(--text-secondary)] py-2">Loading diff…</div>
                            ) : diffState?.error ? (
                              <div className="text-[var(--danger)] py-2">{diffState.error}</div>
                            ) : !diffState?.diff?.trim() ? (
                              <div className="text-[var(--text-secondary)] py-2 italic">
                                Identical to the latest saved revision.
                              </div>
                            ) : (
                              <div className="space-y-0.5 leading-5">
                                {diffState.diff.split("\n").map((line, idx) => {
                                  const cls = line.startsWith("+") && !line.startsWith("+++")
                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                    : line.startsWith("-") && !line.startsWith("---")
                                      ? "bg-red-500/15 text-red-700 dark:text-red-300"
                                      : line.startsWith("@@")
                                        ? "text-[var(--accent)] opacity-80"
                                        : "text-[var(--text-secondary)]";
                                  return (
                                    <div key={idx} className={`px-2 whitespace-pre-wrap break-all rounded-sm ${cls}`}>
                                      {line || " "}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div ref={viewerScrollRef} className="h-full overflow-auto">
            {file.path.endsWith(".mmd") ? (
              <MermaidViewer source={file.content} className="p-8" filename={file.title} />
            ) : file.path.endsWith(".html") ? (
              <HtmlViewer html={file.content} dark={reportDark} full={contentWidth === "full"} />
            ) : (
              <MarkdownViewer content={file.content} className="p-8" width={contentWidth} />
            )}
            {!file.path.endsWith(".mmd") && !file.path.endsWith(".html") && onNavigateToFile && (
              <BacklinksPanel fileId={file.id} onSelectFile={onNavigateToFile} />
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingModeSwitch !== null}
        onClose={() => setPendingModeSwitch(null)}
        onConfirm={() => {
          const target = pendingModeSwitch;
          setPendingModeSwitch(null);
          if (target) applyModeSwitch(target);
        }}
        title="Discard unsaved changes?"
        message="You have unsaved edits in this document. Switching tabs will discard them."
        confirmLabel="Discard changes"
        destructive
      />

      <DeleteConfirmDialog
        open={deleteDialogOpen}
        title={file.title}
        onClose={() => setDeleteDialogOpen(false)}
        onConfirm={handleDeleteConfirm}
        loading={deleting}
      />

      <GitErrorDialog
        open={gitErrorOpen}
        onClose={() => setGitErrorOpen(false)}
        title={gitErrorTitle}
        body={gitErrorBody}
        detail={gitErrorDetail}
      />

      {editHtmlOpen && file && (
        <HtmlEditor
          fileId={file.id}
          initial={file.content}
          expectedUpdatedAt={file.updated_at}
          onClose={() => { setEditHtmlOpen(false); setHtmlEditorDirty(false); }}
          onDirtyChange={setHtmlEditorDirty}
          onSaved={(updatedFile) => {
            const issuedFor = file.id;
            setHtmlEditorDirty(false);
            if (fileIdRef.current !== issuedFor) {
              if (updatedFile.git_warning) {
                console.warn(`[kontexta] git_warning for stale file ${issuedFor}:`, updatedFile.git_warning);
              }
              return;
            }
            setFile(updatedFile);
            if (updatedFile.git_warning) {
              setGitErrorTitle("Git commit failed");
              setGitErrorBody("Your changes were saved to the database, but Kontexta could not create a Git history entry for this file.");
              setGitErrorDetail(updatedFile.git_warning);
              setGitErrorOpen(true);
            }
          }}
        />
      )}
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

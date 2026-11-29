"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpen, FileText, Folder } from "lucide-react";
import { toast } from "sonner";
import { TopBar } from "@/components/layout/top-bar";
import { ThreePane } from "@/components/layout/three-pane";
import { FolderTree } from "@/components/folder-tree/folder-tree";
import { FileList } from "@/components/file-list/file-list";
import { ContentPane } from "@/components/content/content-pane";
import type { PaletteCommand, SearchResult } from "@/components/search/search-dialog";
import type { Tab as DocsTab } from "@/components/docs/docs-modal";
import { HooksBanner } from "@/components/agents/hooks-banner";
import { useDiscardGuard } from "@/hooks/use-discard-guard";
import { useProjects } from "@/hooks/use-projects";
import { useFiles } from "@/hooks/use-files";
import { useFolders } from "@/hooks/use-folders";
import { useWebSocket } from "@/hooks/use-websocket";
import { useUnresolvedConflicts } from "@/hooks/use-unresolved-conflicts";
import { isRootKnowledgeFolder, isJournalFile, isJournalFolder } from "@/lib/kb-layout";
import { useMediaQuery } from "@/hooks/use-media-query";
import { Breadcrumb, type BreadcrumbSegment } from "@/components/layout/breadcrumb";
import { IconRail } from "@/components/layout/icon-rail";
import { AppRail } from "@/components/layout/app-rail";

const SearchDialog = dynamic(
  () => import("@/components/search/search-dialog").then((m) => m.SearchDialog),
  { ssr: false }
);
const AboutDialog = dynamic(
  () => import("@/components/about/about-dialog").then((m) => m.AboutDialog),
  { ssr: false }
);
const DocsModal = dynamic(
  () => import("@/components/docs/docs-modal").then((m) => m.DocsModal),
  { ssr: false }
);
const FirstRunWizard = dynamic(
  () => import("@/components/file-list/first-run-wizard").then((m) => m.FirstRunWizard),
  { ssr: false }
);
const NewFileDialog = dynamic(
  () => import("@/components/content/new-file-dialog").then((m) => m.NewFileDialog),
  { ssr: false }
);
const NewFolderDialog = dynamic(
  () => import("@/components/folder-tree/new-folder-dialog").then((m) => m.NewFolderDialog),
  { ssr: false }
);
const DeleteFolderDialog = dynamic(
  () => import("@/components/folder-tree/delete-folder-dialog").then((m) => m.DeleteFolderDialog),
  { ssr: false }
);
const UnregisterModal = dynamic(
  () => import("@/components/file-list/unregister-modal").then((m) => m.UnregisterModal),
  { ssr: false }
);
const PublishDialog = dynamic(
  () => import("@/components/publish/publish-dialog").then((m) => m.PublishDialog),
  { ssr: false }
);

const SearchDialog = dynamic(
  () => import("@/components/search/search-dialog").then((m) => m.SearchDialog),
  { ssr: false }
);
const AboutDialog = dynamic(
  () => import("@/components/about/about-dialog").then((m) => m.AboutDialog),
  { ssr: false }
);
const DocsModal = dynamic(
  () => import("@/components/docs/docs-modal").then((m) => m.DocsModal),
  { ssr: false }
);
const FirstRunWizard = dynamic(
  () => import("@/components/file-list/first-run-wizard").then((m) => m.FirstRunWizard),
  { ssr: false }
);
const NewFileDialog = dynamic(
  () => import("@/components/content/new-file-dialog").then((m) => m.NewFileDialog),
  { ssr: false }
);
const NewFolderDialog = dynamic(
  () => import("@/components/folder-tree/new-folder-dialog").then((m) => m.NewFolderDialog),
  { ssr: false }
);
const DeleteFolderDialog = dynamic(
  () => import("@/components/folder-tree/delete-folder-dialog").then((m) => m.DeleteFolderDialog),
  { ssr: false }
);
const UnregisterModal = dynamic(
  () => import("@/components/file-list/unregister-modal").then((m) => m.UnregisterModal),
  { ssr: false }
);
const PublishDialog = dynamic(
  () => import("@/components/publish/publish-dialog").then((m) => m.PublishDialog),
  { ssr: false }
);

type SortBy = "name" | "updated_at" | "created_at";

const SHOW_JOURNAL_STORAGE_KEY = "kontexta:show-journal:v1";
const RECENT_FILES_STORAGE_KEY = "kontexta:recent-files:v1";
const FOCUS_MODE_STORAGE_KEY = "kontexta:focus-mode:v1";

/** True once `flag` has ever been true (lets lazily-loaded dialogs mount on first open and stay mounted). */
function useEverTrue(flag: boolean): boolean {
  const ever = useRef(false);
  if (flag) ever.current = true;
  return ever.current;
}

/** True once `flag` has ever been true (lets lazily-loaded dialogs mount on first open and stay mounted). */
function useEverTrue(flag: boolean): boolean {
  const ever = useRef(false);
  if (flag) ever.current = true;
  return ever.current;
}

export default function HomePage() {
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [docsTab, setDocsTab] = useState<DocsTab | undefined>(undefined);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardInitialStep, setWizardInitialStep] = useState(1);
  const [welcomeRefreshKey, setWelcomeRefreshKey] = useState(0);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderBucketPrefix, setFolderBucketPrefix] = useState<string | null>(null);
  const [deleteFolderConfirmOpen, setDeleteFolderConfirmOpen] = useState(false);
  const [unregisterConfirmOpen, setUnregisterConfirmOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishMode, setPublishMode] = useState<"publish" | "view">("publish");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [deletingFolder, setDeletingFolder] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [targetProjectId, setTargetProjectId] = useState<number | null>(null);
  const [selectedSection, setSelectedSection] = useState<"projects" | "knowledge" | "favorites" | "tags" | null>(null);
  const [selectedFileId, setSelectedFileId] = useState<number | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tags, setTags] = useState<Array<{ id: number; name: string; count: number }>>([]);
  const [sortBy, setSortBy] = useState<SortBy>("updated_at");
  const [folderRefreshKey, setFolderRefreshKey] = useState(0);
  const [showJournal, setShowJournal] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [recentFileIds, setRecentFileIds] = useState<number[]>([]);
  const [mobileTab, setMobileTab] = useState<"browse" | "files" | "read">("files");
  const pendingDeepLinkRef = useRef<number | null>(null);

  // On first-time setup (?setup=1), configure (?configure=1), or graph deep-link (?file=ID), apply and clean URL.
  const searchParams = useSearchParams();
  useEffect(() => {
    const setupParam = searchParams.get("setup");
    const configureParam = searchParams.get("configure");
    const fileParam = searchParams.get("file");
    let changed = false;
    const url = new URL(window.location.href);

    if (setupParam === "1") {
      setWizardInitialStep(1);
      setWizardOpen(true);
      url.searchParams.delete("setup");
      changed = true;
    }

    if (configureParam === "1") {
      setDocsOpen(true);
      url.searchParams.delete("configure");
      changed = true;
    }

    if (fileParam && /^\d+$/.test(fileParam)) {
      const fid = Number(fileParam);
      if (fid > 0) {
        pendingDeepLinkRef.current = fid;
        setSelectedFileId(fid);
        setMobileTab("read");
      }
      url.searchParams.delete("file");
      changed = true;
    }

    if (changed) {
      window.history.replaceState({}, "", url.toString());
    }
  // Only run once on mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore navigation state from sessionStorage after mount (avoids SSR hydration mismatch)
  useEffect(() => {
    const storedSection = sessionStorage.getItem("selectedSection") as "projects" | "knowledge" | "favorites" | "tags" | null;
    const storedProjectId = sessionStorage.getItem("selectedProjectId");
    if (storedSection) {
      setSelectedSection(storedSection);
    } else {
      setSelectedSection("knowledge");
    }
    if (storedProjectId) setSelectedProjectId(Number(storedProjectId));
    try {
      if (localStorage.getItem(SHOW_JOURNAL_STORAGE_KEY) === "true") {
        setShowJournal(true);
      }
      if (localStorage.getItem(FOCUS_MODE_STORAGE_KEY) === "true") {
        setFocusMode(true);
      }
      const rawRecent = localStorage.getItem(RECENT_FILES_STORAGE_KEY);
      if (rawRecent) {
        const parsed = JSON.parse(rawRecent);
        if (Array.isArray(parsed)) {
          setRecentFileIds(parsed.filter((x) => typeof x === "number" && x > 0).slice(0, 6));
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!selectedFileId) return;
    setRecentFileIds((prev) => {
      const next = [selectedFileId, ...prev.filter((id) => id !== selectedFileId)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_FILES_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [selectedFileId]);

  const handleToggleShowJournal = useCallback(() => {
    const next = !showJournal;
    setShowJournal(next);
    try {
      localStorage.setItem(SHOW_JOURNAL_STORAGE_KEY, String(next));
    } catch {}
    if (!next && selectedSection === "knowledge" && isJournalFolder(selectedFolder)) {
      setSelectedFolder(null);
    }
  }, [showJournal, selectedSection, selectedFolder]);

  const { projects, loading: projectsLoading, refresh: refreshProjects } = useProjects();
  const unresolvedConflicts = useUnresolvedConflicts();

  const handleUnregisterProject = async () => {
    if (!selectedProjectId) return;
    try {
      const response = await fetch(`/api/projects/${selectedProjectId}`, {
        method: "DELETE",
      });
      if (response.ok) {
        setSelectedProjectId(null);
        setSelectedSection(null);
        setSelectedFolder(null);
        setSelectedFileId(null);
        sessionStorage.removeItem("selectedSection");
        sessionStorage.removeItem("selectedProjectId");
        refreshProjects();
        toast.success("Project unregistered");
      } else {
        const data = await response.json().catch(() => ({}));
        toast.error(data.error || "Failed to unregister project");
      }
    } catch (error: any) {
      toast.error(`Failed to unregister project: ${error?.message ?? "Network error"}`);
    }
  };

  const { folders: knowledgeFolders, basePath: knowledgeBasePath } = useFolders(null, folderRefreshKey);
  // Fetch project-specific folders when a project is selected
  const { folders: projectFolders, basePath: projectBasePath } = useFolders(
    selectedSection === "projects" ? selectedProjectId : null,
    folderRefreshKey
  );

  // Single global fetch: `allFiles` is the source of truth for both the
  // project view and the KB view. `files` is the project-scoped slice
  // derived in JS to avoid a duplicate /api/files round-trip on every
  // section switch (the previous code ran two near-identical fetches at
  // initial paint).
  const { files: allFiles, loading: filesLoading, refresh: refreshAllFiles } = useFiles({});
  const refreshFiles = refreshAllFiles;
  const files = useMemo(() => {
    // Hide profile.md from the middle file-list pane: it stays accessible from the folder tree (knowledgeFiles) as a dedicated UserCircle entry.
    let base = allFiles.filter((f) => !(f.project_id === null && /(^|[\\/])knowledge[\\/]profile\.md$/i.test(f.path)));
    if (!showJournal) base = base.filter((f) => !isJournalFile(f, knowledgeBasePath));
    if (selectedSection === "favorites") base = base.filter((f) => f.favorite);
    else if (selectedSection === "projects" && selectedProjectId !== null) base = base.filter((f) => f.project_id === selectedProjectId);
    if (selectedTag) base = base.filter((f) => (f.tags ?? []).includes(selectedTag));
    return base;
  }, [allFiles, selectedSection, selectedProjectId, selectedTag, showJournal, knowledgeBasePath]);
  const knowledgeFiles = useMemo(
    () => allFiles.filter((f) => !f.project_id && (showJournal || !isJournalFile(f, knowledgeBasePath))),
    [allFiles, showJournal, knowledgeBasePath]
  );

  const syncFileContext = useCallback(
    (file: { id: number; path: string; project_id?: number | null; content_class?: string | null }) => {
      if (file.project_id) {
        const proj = projects.find((p) => p.id === file.project_id);
        setSelectedSection("projects");
        setSelectedProjectId(file.project_id);
        sessionStorage.setItem("selectedSection", "projects");
        sessionStorage.setItem("selectedProjectId", String(file.project_id));
        if (proj?.path && file.path.startsWith(proj.path)) {
          const rel = file.path.slice(proj.path.length).replace(/^[\/\\]+/, "");
          const parts = rel.split(/[\/\\]/);
          const folder = parts.slice(0, -1).join("/");
          setSelectedFolder(folder || null);
        } else {
          setSelectedFolder(null);
        }
      } else {
        setSelectedSection("knowledge");
        setSelectedProjectId(null);
        sessionStorage.setItem("selectedSection", "knowledge");
        sessionStorage.removeItem("selectedProjectId");
        if (!showJournal && isJournalFile(file, knowledgeBasePath)) {
          setSelectedFolder(null);
        } else if (knowledgeBasePath && file.path.startsWith(knowledgeBasePath)) {
          const rel = file.path.slice(knowledgeBasePath.length).replace(/^[\/\\]+/, "");
          const parts = rel.split(/[\/\\]/);
          const folder = parts.slice(0, -1).join("/");
          setSelectedFolder(folder || null);
        } else {
          setSelectedFolder(null);
        }
      }
    },
    [projects, knowledgeBasePath, showJournal]
  );

  useEffect(() => {
    if (pendingDeepLinkRef.current == null) return;
    const file = allFiles.find((f) => f.id === pendingDeepLinkRef.current);
    if (!file) return;
    syncFileContext(file);
    pendingDeepLinkRef.current = null;
  }, [allFiles, syncFileContext]);

  // Refresh tags whenever the file set changes: counts depend on membership.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/tags");
        if (!r.ok) return;
        const t = (await r.json()) as Array<{ id: number; name: string; color: string | null; count: number }>;
        if (!cancelled) setTags(t);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [allFiles]);

  // Tag is its own axis: clear the other filters so the file list only reflects the tag. Dirty check runs before any state change so a Cancel leaves the UI untouched.
  const handleSelectTag = (tag: string | null) => {
    if (tag && !guardDiscard(() => handleSelectTag(tag))) return;
    setSelectedTag(tag);
    if (tag) {
      setSelectedSection("tags");
      setSelectedProjectId(null);
      setSelectedFolder(null);
      setSelectedFileId(null);
      setMobileTab("files");
      sessionStorage.setItem("selectedSection", "tags");
      sessionStorage.removeItem("selectedProjectId");
    }
  };

  const selectedProject = projects.find((p) => p.id === selectedProjectId);

  // Dialogs load lazily on first open, then stay mounted so internal state
  // (e.g. the Docs modal's last tab, About's cached data, close handling)
  // behaves exactly as it did when they were always mounted.
  const searchMounted = useEverTrue(searchOpen);
  const aboutMounted = useEverTrue(aboutOpen);
  const docsMounted = useEverTrue(docsOpen);
  const newFileMounted = useEverTrue(newFileOpen);
  const newFolderMounted = useEverTrue(newFolderOpen);
  const deleteFolderMounted = useEverTrue(deleteFolderConfirmOpen);
  const unregisterMounted = useEverTrue(unregisterConfirmOpen);
  const publishMounted = useEverTrue(publishOpen);

  const wsRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleWebSocketEvent = useCallback(
    (_event: { type: string; path: string }) => {
      // Coalesce bursty watcher events into one refresh (throttle, not debounce:
      // a continuous stream must still refresh within ~350ms) and DO NOT toggle
      // selectedFileId so active editor drafts aren't interrupted.
      if (wsRefreshTimerRef.current) return;
      wsRefreshTimerRef.current = setTimeout(() => {
        wsRefreshTimerRef.current = null;
        refreshAllFiles();
      }, 350);
    },
    [refreshAllFiles]
  );

  useEffect(() => {
    return () => {
      if (wsRefreshTimerRef.current) clearTimeout(wsRefreshTimerRef.current);
    };
  }, []);

  useWebSocket(handleWebSocketEvent);

  const isPhone = useMediaQuery("(max-width: 767px)");

  // Gate the first client paint: SSR markup can't know the real viewport,
  // so without this the desktop layout flashes before snapping to the
  // tablet/phone layout once useMediaQuery's lazy initializer kicks in.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  // ContentPane reports unsaved-edit state up via onDirtyChange; selection handlers gate on it through an in-app dialog.
  const { confirmDiscardIfDirty: guardDiscard, setDirty, dialog: discardDialog } = useDiscardGuard();

  const handleSelectProject = (projectId: number) => {
    if (!guardDiscard(() => handleSelectProject(projectId))) return;
    setSelectedProjectId(projectId);
    setSelectedSection("projects");
    setSelectedFileId(null);
    setSelectedFolder(null);
    setSelectedTag(null);
    setMobileTab("files");
    sessionStorage.setItem("selectedSection", "projects");
    sessionStorage.setItem("selectedProjectId", String(projectId));
  };

  const handleSelectKnowledge = () => {
    if (!guardDiscard(() => handleSelectKnowledge())) return;
    setSelectedSection("knowledge");
    setSelectedProjectId(null);
    setSelectedFileId(null);
    setSelectedFolder(null);
    setSelectedTag(null);
    setMobileTab("files");
    sessionStorage.setItem("selectedSection", "knowledge");
    sessionStorage.removeItem("selectedProjectId");
  };

  const handleSelectFavorites = () => {
    if (!guardDiscard(() => handleSelectFavorites())) return;
    setSelectedSection("favorites");
    setSelectedProjectId(null);
    setSelectedFileId(null);
    setSelectedFolder(null);
    setSelectedTag(null);
    setMobileTab("files");
    sessionStorage.setItem("selectedSection", "favorites");
    sessionStorage.removeItem("selectedProjectId");
  };

  // Atomically switches to KB section AND selects a specific folder
  // (avoids the race where handleSelectKnowledge clears selectedFolder)
  const handleSelectKnowledgeFolder = (folderPath: string | null) => {
    if (!guardDiscard(() => handleSelectKnowledgeFolder(folderPath))) return;
    setSelectedSection("knowledge");
    setSelectedProjectId(null);
    setSelectedFileId(null);
    setSelectedFolder(folderPath);
    setSelectedTag(null);
    setMobileTab("files");
    sessionStorage.setItem("selectedSection", "knowledge");
    sessionStorage.removeItem("selectedProjectId");
  };

  const handleSelectFile = (fileId: number, fromTree?: boolean) => {
    if (fileId !== selectedFileId && !guardDiscard(() => handleSelectFile(fileId, fromTree))) return;
    const file = allFiles.find((f) => f.id === fileId);
    if (file) syncFileContext(file);
    setSelectedFileId(fileId);
    setMobileTab("read");
  };

  const handleSelectFolder = (folderPath: string | null) => {
    if (!guardDiscard(() => handleSelectFolder(folderPath))) return;
    setSelectedFolder(folderPath);
    setSelectedFileId(null);
    setMobileTab("files");
  };

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const response = await fetch("/api/refresh", {
        method: "POST",
        body: JSON.stringify({ projectId: selectedProjectId }),
        headers: { "Content-Type": "application/json" },
      });
      if (response.ok) {
        refreshFiles();
        refreshAllFiles();
        setFolderRefreshKey((k) => k + 1);
        toast.success("Index refreshed");
      } else {
        const data = await response.json().catch(() => ({}));
        toast.error(data.error || "Refresh failed");
      }
    } catch (error: any) {
      toast.error(`Failed to refresh: ${error?.message ?? "Network error"}`);
    } finally {
      setIsRefreshing(false);
    }
  }, [selectedProjectId, refreshFiles, refreshAllFiles]);

  const handleSearchSelect = (result: { id: number; path: string; project_id: number | null; content_class?: string | null }) => {
    if (result.id !== selectedFileId && !guardDiscard(() => handleSearchSelect(result))) return;
    syncFileContext(result);
    setSelectedFileId(result.id);
    setMobileTab("read");
    setSearchOpen(false);
  };

  const handleCreateFile = async (
    title: string,
    content: string,
    destination: "knowledge" | "project" | "kontexta",
    folder?: string,
    format?: "md" | "mmd" | "html",
    kind?: "dictionary" | "note"
  ) => {
    try {
      const response = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          content,
          destination,
          projectId: selectedProjectId,
          folder,
          format,
          kind,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setNewFileOpen(false);
        toast.success(`Created "${title}"`);
        await refreshAllFiles();
        if (typeof data.id === "number") setSelectedFileId(data.id);
        return true;
      } else {
        toast.error(data.error || "Failed to create file");
        return false;
      }
    } catch (error: any) {
      toast.error(`Failed to create file: ${error?.message ?? "Network error"}`);
      return false;
    }
  };

  const handleDeleteFile = async (fileId: number) => {
    try {
      const response = await fetch(`/api/files/${fileId}`, {
        method: "DELETE",
      });
      if (response.ok) {
        refreshAllFiles();
        setFolderRefreshKey((k) => k + 1);
        setSelectedFileId((prev) => (prev === fileId ? null : prev));
        toast.success("File deleted");
      } else {
        const data = await response.json().catch(() => ({}));
        toast.error(data.error || "Failed to delete file");
      }
    } catch (error: any) {
      toast.error(`Failed to delete file: ${error?.message ?? "Network error"}`);
    }
  };

  const handleCreateFolder = async (name: string) => {
    try {
      const response = await fetch("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: targetProjectId && targetProjectId > 0 ? targetProjectId : null,
          name
        }),
      });
      if (response.ok) {
        setNewFolderOpen(false);
        // Navigate to the correct section AND into the new folder so the
        // user sees what they just created instead of landing at the root.
        if (!targetProjectId || targetProjectId === 0) {
          setSelectedSection("knowledge");
          setSelectedProjectId(null);
          setSelectedFolder(name);
          sessionStorage.setItem("selectedSection", "knowledge");
          sessionStorage.removeItem("selectedProjectId");
        } else {
          setSelectedFolder(name);
        }
        // Bump the key to trigger folder re-fetch without full page reload
        setFolderRefreshKey((k) => k + 1);
        toast.success(`Folder "${name}" created`);
        return true;
      } else {
        const data = await response.json().catch(() => ({}));
        toast.error(data.error || "Failed to create folder");
        return false;
      }
    } catch (error: any) {
      toast.error(`Failed to create folder: ${error?.message ?? "Network error"}`);
      return false;
    }
  };

  const handleDeleteFolder = () => {
    if (selectedFolder) {
      if (selectedSection === "knowledge" && isRootKnowledgeFolder(selectedFolder)) {
        return;
      }
      setDeleteFolderConfirmOpen(true);
    }
  };

  const onConfirmDeleteFolder = async () => {
    if (!selectedFolder) return;
    if (selectedSection === "knowledge" && isRootKnowledgeFolder(selectedFolder)) {
      toast.error("Cannot delete root knowledge folders");
      setDeleteFolderConfirmOpen(false);
      return;
    }
    setDeletingFolder(true);
    try {
      const response = await fetch(`/api/folders?name=${encodeURIComponent(selectedFolder)}&projectId=${selectedProjectId || ""}`, {
        method: "DELETE",
      });
      if (response.ok) {
        setSelectedFolder(null);
        setFolderRefreshKey((k) => k + 1);
        setDeleteFolderConfirmOpen(false);
        toast.success("Folder deleted");
      } else {
        const data = await response.json().catch(() => ({}));
        toast.error(data.error || "Failed to delete folder");
      }
    } catch (error: any) {
      toast.error(`Failed to delete folder: ${error?.message ?? "Network error"}`);
    } finally {
      setDeletingFolder(false);
    }
  };

  const handleToggleFocus = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(FOCUS_MODE_STORAGE_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        handleToggleFocus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleToggleFocus]);

  const breadcrumbSegments: BreadcrumbSegment[] = useMemo(() => {
    const segs: BreadcrumbSegment[] = [];
    if (selectedSection === "favorites") {
      segs.push({ label: "Favorites", onClick: handleSelectFavorites });
    } else if (selectedSection === "knowledge") {
      segs.push({ label: "Knowledge", onClick: handleSelectKnowledge });
    } else if (selectedSection === "projects" && selectedProject) {
      segs.push({ label: selectedProject.name, onClick: () => handleSelectProject(selectedProject.id) });
    } else if (selectedSection === "tags" && selectedTag) {
      segs.push({ label: `#${selectedTag}`, onClick: () => handleSelectTag(selectedTag) });
    }

    const file = selectedFileId
      ? files.find((x) => x.id === selectedFileId) || allFiles.find((x) => x.id === selectedFileId)
      : null;

    const sectionBase =
      selectedSection === "projects"
        ? selectedProject?.path ?? null
        : knowledgeBasePath ?? null;

    let folderSegments: string[] = [];
    if (file && sectionBase && file.path?.startsWith(sectionBase)) {
      // Normalize separators: on Windows both paths are backslash-separated, so splitting on "/" alone yields one giant segment.
      const rel = file.path.slice(sectionBase.length).replace(/\\/g, "/").replace(/^\/+/, "");
      const parts = rel.split("/").filter(Boolean);
      folderSegments = parts.slice(0, -1);
    } else if (selectedFolder) {
      folderSegments = selectedFolder.split("/").filter(Boolean);
    }

    folderSegments.forEach((part) => segs.push({ label: part }));
    if (file) segs.push({ label: file.title });
    return segs;
  }, [selectedSection, selectedProject, selectedFileId, files, allFiles, knowledgeBasePath, selectedFolder]);

  const railItems = projects.map((p) => ({
    id: `p-${p.id}`,
    label: p.name,
    active: selectedSection === "projects" && selectedProjectId === p.id,
    onClick: () => handleSelectProject(p.id),
  }));

  const railFooter = {
    id: "kb",
    label: "Knowledge Base",
    active: selectedSection === "knowledge",
    onClick: handleSelectKnowledge,
  };

  const recentFiles = useMemo<SearchResult[]>(() => {
    const byId = new Map(allFiles.map((f) => [f.id, f]));
    const out: SearchResult[] = [];
    for (const id of recentFileIds) {
      const f = byId.get(id);
      if (!f) continue;
      if (!showJournal && isJournalFile(f, knowledgeBasePath)) continue;
      out.push({
        id: f.id,
        title: f.title,
        storage_type: f.storage_type ?? "local",
        path: f.path,
        project_id: f.project_id ?? null,
        content_class: f.content_class ?? null,
      });
    }
    return out;
  }, [allFiles, recentFileIds, showJournal, knowledgeBasePath]);

  const handleOpenProfile = useCallback(() => {
    const profileFile = allFiles.find(
      (f) => f.project_id === null && /(^|[\\/])knowledge[\\/]profile\.md$/i.test(f.path)
    );
    if (profileFile) {
      if (profileFile.id !== selectedFileId && !guardDiscard(() => handleOpenProfile())) return;
      syncFileContext(profileFile);
      setSelectedFileId(profileFile.id);
      setMobileTab("read");
    } else {
      setWizardInitialStep(3);
      setWizardOpen(true);
    }
  }, [allFiles, selectedFileId, guardDiscard, syncFileContext]);

  const projectFileCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    for (const f of allFiles) {
      if (f.project_id != null) {
        counts[f.project_id] = (counts[f.project_id] ?? 0) + 1;
      }
    }
    return counts;
  }, [allFiles]);

  const selectedFileFavorite = useMemo(() => {
    if (selectedFileId == null) return undefined;
    return allFiles.find((f) => f.id === selectedFileId)?.favorite;
  }, [allFiles, selectedFileId]);

  const handleToggleFavorite = useCallback(async (fileId: number, next: boolean) => {
    try {
      const res = await fetch(`/api/files/${fileId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ favorite: next }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      refreshAllFiles();
    } catch (e: any) {
      toast.error(`Failed to update favorite: ${e?.message ?? "Network error"}`);
    }
  }, [refreshAllFiles]);

  const paletteCommands = useMemo<PaletteCommand[]>(
    () => [
      { id: "new-file", label: "New File", hint: "Create a KB or project note", onRun: () => setNewFileOpen(true) },
      { id: "toggle-focus", label: focusMode ? "Exit Focus Mode" : "Toggle Focus Mode", hint: "Ctrl/Cmd+\\", onRun: handleToggleFocus },
      { id: "graph", label: "Open Knowledge Graph", hint: "/graph", onRun: () => router.push("/graph") },
      { id: "hygiene", label: "Knowledge Hygiene", hint: "/hygiene", onRun: () => router.push("/hygiene") },
      { id: "toggle-journal", label: showJournal ? "Hide Journal Files" : "Show Journal Files", hint: "Toggle agent journal visibility", onRun: handleToggleShowJournal },
      { id: "refresh", label: "Scan / Refresh Files", hint: "Re-scan disk for changes", onRun: () => { void handleRefresh(); } },
      { id: "calendar", label: "Open Calendar", hint: "/calendar", onRun: () => router.push("/calendar") },
      { id: "conflicts", label: "View Sync Conflicts", hint: "/conflicts", onRun: () => router.push("/conflicts") },
      { id: "brain", label: "Brain & Relay Sync", hint: "/brain", onRun: () => router.push("/brain") },
      { id: "configure", label: "Configure Kontexta", hint: "Tools, Agents, Journal settings", onRun: () => setDocsOpen(true) },
      { id: "publish", label: "Publish Documentation", hint: "Build static HTML docs", onRun: () => { setPublishMode("publish"); setPublishOpen(true); } },
    ],
    [focusMode, handleToggleFocus, showJournal, router, handleToggleShowJournal, handleRefresh]
  );

  if (!hydrated) {
    return <div className="h-screen bg-[var(--bg-primary)]" />;
  }

  const folderTreeEl = (
    <FolderTree
      projects={projects}
      projectFiles={files}
      knowledgeFiles={knowledgeFiles}
      selectedProjectId={selectedProjectId}
      selectedSection={selectedSection}
      selectedFolder={selectedFolder}
      projectFolders={projectFolders || []}
      knowledgeFolders={knowledgeFolders || []}
      projectBasePath={projectBasePath}
      knowledgeBasePath={knowledgeBasePath}
      projectFileCounts={projectFileCounts}
      onSelectProject={handleSelectProject}
      onSelectKnowledge={handleSelectKnowledge}
      onSelectFavorites={handleSelectFavorites}
      onSelectKnowledgeFolder={handleSelectKnowledgeFolder}
      onSelectFolder={handleSelectFolder}
      onSelectFile={(id) => handleSelectFile(id, true)}
      selectedTag={selectedTag}
      tags={tags}
      onSelectTag={handleSelectTag}
      onCreateBucketFolder={(bucket) => {
        setTargetProjectId(0);
        setFolderBucketPrefix(bucket);
        setNewFolderOpen(true);
      }}
      showJournal={showJournal}
      onToggleShowJournal={handleToggleShowJournal}
    />
  );

  const fileListEl = (
    <FileList
      files={files}
      selectedFileId={selectedFileId}
      onSelectFile={handleSelectFile}
      sortBy={sortBy}
      onSortChange={setSortBy}
      selectedFolder={selectedFolder}
      selectedProject={selectedProject ?? null}
      selectedSection={selectedSection}
      basePath={selectedSection === "projects" ? projectBasePath : knowledgeBasePath}
      loading={filesLoading || projectsLoading}
      onUnregisterProject={() => setUnregisterConfirmOpen(true)}
      onDeleteFolder={handleDeleteFolder}
      projects={projects}
      onUploaded={refreshAllFiles}
      onRefresh={handleRefresh}
      onOnboarded={() => { refreshProjects(); refreshFiles(); }}
      refreshing={isRefreshing}
      onNewFile={() => setNewFileOpen(true)}
      onToggleFavorite={handleToggleFavorite}
      onDeleteFile={handleDeleteFile}
      showJournal={showJournal}
    />
  );

  const contentPaneEl = (
    <ContentPane
      fileId={selectedFileId}
      onDelete={handleDeleteFile}
      onChanged={refreshAllFiles}
      onDirtyChange={setDirty}
      onNavigateToFile={(id) => handleSelectFile(id)}
      allTags={tags}
      onSelectTag={(t) => handleSelectTag(t)}
      focusMode={focusMode}
      onToggleFocus={handleToggleFocus}
      recentFiles={recentFiles}
      onNewFile={() => setNewFileOpen(true)}
      onOpenProfile={handleOpenProfile}
      unresolvedConflicts={unresolvedConflicts}
      externalFavorite={selectedFileFavorite}
      welcomeRefreshKey={welcomeRefreshKey}
    />
  );

  return (
    <div className="h-screen flex flex-col">
      <TopBar
        onSearch={() => setSearchOpen(true)}
        onAbout={() => setAboutOpen(true)}
        onConfigure={() => setDocsOpen(true)}
        onPublish={() => { setPublishMode("publish"); setPublishOpen(true); }}
        onViewPublished={() => window.open('/api/publish/html', '_blank')}
        onNewFile={() => setNewFileOpen(true)}
        focusMode={focusMode}
        onToggleFocus={handleToggleFocus}
        unresolvedConflicts={unresolvedConflicts}
      />
      <Breadcrumb segments={breadcrumbSegments} />
      {discardDialog}
      <HooksBanner onOpen={() => { setDocsTab("agents"); setDocsOpen(true); }} />

      <div className="flex flex-1 min-h-0">
        <AppRail
          unresolvedConflicts={unresolvedConflicts}
          onConfigure={() => setDocsOpen(true)}
          onLock={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            router.push("/login");
          }}
        />
        <ThreePane
          isPhone={isPhone}
          mobileTab={mobileTab}
          leftCollapsed={focusMode}
          middleCollapsed={focusMode}
          leftRail={<IconRail items={railItems} footer={railFooter} unresolvedConflicts={unresolvedConflicts} />}
          left={folderTreeEl}
          middle={fileListEl}
          right={contentPaneEl}
        />
      </div>

      {isPhone && (
        <nav
          aria-label="Mobile navigation"
          className="h-14 shrink-0 border-t border-[var(--border)] bg-[var(--bg-secondary)] grid grid-cols-3 text-xs"
        >
          <button
            type="button"
            onClick={() => setMobileTab("browse")}
            aria-current={mobileTab === "browse" ? "page" : undefined}
            className={`flex flex-col items-center justify-center gap-1 transition-colors ${
              mobileTab === "browse" ? "text-[var(--accent)] font-semibold" : "text-[var(--text-secondary)]"
            }`}
          >
            <Folder className="w-4 h-4" aria-hidden />
            <span>Browse</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("files")}
            aria-current={mobileTab === "files" ? "page" : undefined}
            className={`flex flex-col items-center justify-center gap-1 transition-colors ${
              mobileTab === "files" ? "text-[var(--accent)] font-semibold" : "text-[var(--text-secondary)]"
            }`}
          >
            <FileText className="w-4 h-4" aria-hidden />
            <span>Files</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("read")}
            aria-current={mobileTab === "read" ? "page" : undefined}
            className={`flex flex-col items-center justify-center gap-1 transition-colors ${
              mobileTab === "read" ? "text-[var(--accent)] font-semibold" : "text-[var(--text-secondary)]"
            }`}
          >
            <BookOpen className="w-4 h-4" aria-hidden />
            <span>Read</span>
          </button>
        </nav>
      )}
      {searchMounted && (
        <SearchDialog
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSelectFile={handleSearchSelect}
          includeJournal={showJournal}
          commands={paletteCommands}
          recentFiles={recentFiles}
        />
      )}

      {aboutMounted && (
        <AboutDialog
          open={aboutOpen}
          onClose={() => setAboutOpen(false)}
        />
      )}

      {docsMounted && (
        <DocsModal
          open={docsOpen}
          onClose={() => { setDocsOpen(false); setDocsTab(undefined); }}
          initialTab={docsTab}
        />
      )}
      {wizardOpen && (
        <FirstRunWizard
          open
          initialStep={wizardInitialStep}
          onClose={() => { setWizardOpen(false); setWizardInitialStep(1); }}
          projects={projects}
          onSaved={() => {
            refreshProjects();
            refreshAllFiles();
            setWelcomeRefreshKey((k) => k + 1);
          }}
        />
      )}

      {newFileMounted && (
        <NewFileDialog
          open={newFileOpen}
          onClose={() => setNewFileOpen(false)}
          onCreate={handleCreateFile}
          currentProjectId={selectedProjectId}
          availableFolders={selectedSection === "knowledge" ? knowledgeFolders : projectFolders}
          defaultFolder={selectedSection === "knowledge" ? (selectedFolder ?? undefined) : undefined}
          showJournal={showJournal}
        />
      )}

      {newFolderMounted && (
        <NewFolderDialog
          open={newFolderOpen}
          onClose={() => { setNewFolderOpen(false); setFolderBucketPrefix(null); }}
          onCreate={handleCreateFolder}
          bucketPrefix={folderBucketPrefix}
        />
      )}

      {deleteFolderMounted && (
        <DeleteFolderDialog
          open={deleteFolderConfirmOpen}
          folderName={selectedFolder || ""}
          onClose={() => setDeleteFolderConfirmOpen(false)}
          onConfirm={onConfirmDeleteFolder}
          loading={deletingFolder}
        />
      )}

      {unregisterMounted && (
        <UnregisterModal
          isOpen={unregisterConfirmOpen}
          projectName={selectedProject?.name || ""}
          onClose={() => setUnregisterConfirmOpen(false)}
          onConfirm={() => {
            handleUnregisterProject();
            setUnregisterConfirmOpen(false);
          }}
        />
      )}

      {publishMounted && (
        <PublishDialog
          isOpen={publishOpen}
          onClose={() => { setPublishOpen(false); setPublishMode("publish"); }}
          mode={publishMode}
          onSwitchToPublish={() => { setPublishMode("publish"); }}
          onPublishSuccess={(r) =>
            toast.success("Publish successful", {
              duration: Infinity,
              closeButton: true,
              description: [
                `${r.docCount ?? 0} docs`,
                r.endpointCount ? `${r.endpointCount} endpoints` : null,
                r.termCount ? `${r.termCount} terms` : null,
                r.output ?? null,
              ]
                .filter(Boolean)
                .join(" · "),
              action: {
                label: "View Published",
                onClick: () => window.open("/api/publish/html", "_blank", "noopener,noreferrer"),
              },
            })
          }
        />
      )}
    </div>
  );
}

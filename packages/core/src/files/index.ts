/**
 * File operations module for Kontexta
 * Handles CRUD operations for .md, .mmd, and .html files with SQLite indexing.
 * HTML content is sanitized via DOMPurify (see ../reports/sanitize.ts) on every write.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, unlinkSync, renameSync, mkdirSync, readdirSync, statSync, lstatSync, existsSync, rmSync } from "node:fs";
import { join, dirname, resolve, sep, isAbsolute, basename, relative } from "node:path";
import { getDatabase } from "../db/index.js";
import { formatGid } from "../identity/gid.js";
import { getMachineId } from "../identity/machine.js";
import { commitFile, commitDelete } from "../git/index.js";
import { createRevision } from "../revisions/index.js";
import { assertAbsolutePathInside, assertPathInside, escapeLike, withLock, fileLockKey } from "../util/safety.js";
import { profileRelPath, repairProfile } from "../profile/index.js";
import { sanitizeHtml } from "../reports/sanitize.js";
import { isIndexedFile } from "../util/extensions.js";
import { validateKnowledgeWrite } from "./layout.js";
import { computeContentClass } from "../content-class/index.js";
import { enqueueOp } from "../storage/outbox.js";
import { inRemoteApply } from "../storage/apply.js";
import type { Op } from "../storage/op.js";
import { toRelPath, isSyncablePath } from "../storage/paths.js";
import { gidOfRow } from "../storage/gids.js";
import { syncFileChunks } from "../retrieval/chunker.js";
import type { FileRecord, Destination, FileFilters, StorageType } from "../types.js";

/**
 * List all folders in a project (recursively)
 */
export function listProjectFolders(projectPath: string, opts?: { dataDir?: string }): string[] {
  const folders = new Set<string>();

  function scan(dir: string, currentRel: string) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir);
    for (const entry of entries) {
      if (entry.startsWith(".") || entry === "node_modules") continue;

      const fullPath = join(dir, entry);
      const relPath = currentRel ? join(currentRel, entry) : entry;

      try {
        // lstatSync (not statSync) so a symlink loop doesn't recurse forever.
        const lst = lstatSync(fullPath);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
          folders.add(relPath);
          scan(fullPath, relPath);
        }
      } catch (e) {
        // Skip files that might have been deleted during scan
      }
    }
  }

  try {
    scan(projectPath, "");
  } catch (e) {
    console.error("Failed to scan project folders:", e);
  }

  // Include virtual folders and folder prefixes from SQLite
  try {
    const db = getDatabase();
    const vRows = db.prepare("SELECT path FROM virtual_folders").all() as Array<{ path: string }>;
    for (const r of vRows) {
      folders.add(r.path);
    }

    // Also include folders derived from file paths
    const fileRows = db.prepare("SELECT path FROM files WHERE storage_type = 'local'").all() as Array<{ path: string }>;
    const root = opts?.dataDir ? resolve(opts.dataDir, "knowledge") : resolve(projectPath);
    for (const fr of fileRows) {
      const rel = relative(root, fr.path);
      if (!rel.startsWith("..") && !isAbsolute(rel)) {
        const parts = rel.split(/[/\\]/);
        for (let i = 1; i < parts.length; i++) {
          folders.add(parts.slice(0, i).join("/"));
        }
      }
    }
  } catch {}

  return Array.from(folders).sort();
}

export const FOLDER_SCAN_SKIP_DIRS = new Set([
  "node_modules", ".git", ".worktrees", "worktrees", "vendor",
  ".next", ".nuxt", ".cache", ".venv", ".tox", ".gradle", ".idea",
  "dist", "build", "out", "target",
]);

/**
 * List all folders in a project that contain at least one .md or .mmd file.
 * Returns only non-empty folders (useful for publish UI).
 */
export function listProjectFoldersWithFiles(projectPath: string, opts?: { dataDir?: string }): string[] {
  const folderFileCount = new Map<string, number>();

  function scan(dir: string, currentRel: string) {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      if (entry.startsWith(".") || FOLDER_SCAN_SKIP_DIRS.has(entry)) continue;

      const fullPath = join(dir, entry);
      const relPath = currentRel ? join(currentRel, entry) : entry;

      try {
        const lst = lstatSync(fullPath);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
          scan(fullPath, relPath);
        } else if (lst.isFile()) {
          if (isIndexedFile(entry)) {
            // relPath is join()-built (native separator) — splitting on a hardcoded "/" silently produced zero ancestors on Windows.
            const parts = relPath.split(sep);
            for (let i = 0; i < parts.length - 1; i++) {
              const ancestor = parts.slice(0, i + 1).join(sep);
              folderFileCount.set(ancestor, (folderFileCount.get(ancestor) ?? 0) + 1);
            }
          }
        }
      } catch (e) {
        // Skip files that might have been deleted during scan
      }
    }
  }

  try {
    scan(projectPath, "");
  } catch (e) {
    console.error("Failed to scan project folders with files:", e);
  }

  // Include non-empty folders from SQLite for inline/local files
  try {
    const db = getDatabase();
    const fileRows = db.prepare("SELECT path FROM files WHERE storage_type = 'local'").all() as Array<{ path: string }>;
    const root = opts?.dataDir ? resolve(opts.dataDir, "knowledge") : resolve(projectPath);
    for (const fr of fileRows) {
      if (isIndexedFile(fr.path)) {
        const rel = relative(root, fr.path);
        if (!rel.startsWith("..") && !isAbsolute(rel)) {
          const parts = rel.split(/[/\\]/);
          for (let i = 0; i < parts.length - 1; i++) {
            const ancestor = parts.slice(0, i + 1).join("/");
            folderFileCount.set(ancestor, (folderFileCount.get(ancestor) ?? 0) + 1);
          }
        }
      }
    }
  } catch {}

  // Return only folders with at least one .md/.mmd file
  const result: string[] = [];
  for (const [folder, count] of folderFileCount.entries()) {
    if (count > 0) result.push(folder);
  }
  return result.sort();
}

export interface CreateFileOptions {
  title: string;
  content: string;
  destination: Destination;
  projectId?: number;
  folder?: string;
  tags?: string[];
  dataDir: string;
  sourcePath?: string;
  /** File extension to write. Defaults to "md". */
  format?: "md" | "mmd" | "html";
  /** Internal-only escape hatch for server-generated trusted HTML (e.g. the publish pipeline's own output) — never set this for agent- or user-supplied content. */
  skipHtmlSanitize?: boolean;
}

export interface FileRecordWithContent extends FileRecord {
  content: string;
  git_warning?: string;
}

export interface ListFilesOptions {
  dataDir: string;
  filters?: FileFilters;
}

/**
 * Compute SHA-256 hash of content
 */
export function computeHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/**
 * Convert name to slug (lowercase, alphanumeric with dashes)
 */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Append a file-mutation op to the outbox — UNLESS we are applying a remote op.
 *
 * Echo suppression, layer 1 (spec 1.4): when a remote op is being applied
 * locally, `applyRemoteOp` runs inside the `applyScope` remote-apply scope. In
 * that case the write routine must persist to DB + disk but NOT enqueue an
 * outbound op (or the change would echo back to the server and loop). On the
 * normal local-write path `inRemoteApply()` is false and the op is appended.
 *
 * Callers invoke this INSIDE their write transaction so the op commits or rolls
 * back atomically with the write (spec 1.3).
 */
function enqueueFileOp(op: Op): void {
  if (inRemoteApply()) return;
  // Files outside the data dir (project repos) never sync.
  const p = op.kind === "file.move" ? (op.payload as { from?: unknown }).from : (op.payload as { path?: unknown }).path;
  if (typeof p === "string" && !isSyncablePath(p)) return;
  enqueueOp(getDatabase(), op);
}

/**
 * Create a new file
 */
export async function createFile(opts: CreateFileOptions): Promise<FileRecordWithContent> {
  const db = getDatabase();
  let { title, content, destination, projectId, folder, tags = [], dataDir, sourcePath, format = "md", skipHtmlSanitize = false } = opts;

  let filePath: string;
  let storageType: StorageType;
  let repairedContent: string;

  const slug = slugify(title);
  if (!slug) {
    throw new Error("Invalid title: produces empty slug");
  }
  const filename = `${slug}.${format}`;

  if (destination === "knowledge") {
    const knowledgeDir = join(dataDir, "knowledge");
    mkdirSync(knowledgeDir, { recursive: true });
    filePath = folder
      ? assertPathInside(knowledgeDir, join(folder, filename))
      : assertPathInside(knowledgeDir, filename);
    validateKnowledgeWrite(relative(knowledgeDir, filePath), "file");
    storageType = "local";
  } else if (destination === "kontexta") {
    if (!projectId) {
      throw new Error("projectId is required for kontexta destination");
    }
    const project = db.prepare("SELECT slug FROM projects WHERE id = ?").get(projectId) as { slug: string } | undefined;
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    const projectDir = join(dataDir, "projects", project.slug);
    mkdirSync(projectDir, { recursive: true });
    filePath = folder
      ? assertPathInside(projectDir, join(folder, filename))
      : assertPathInside(projectDir, filename);
    storageType = "local";
  } else if (destination === "project") {
    if (!projectId) {
      throw new Error("projectId is required for project destination");
    }
    const project = db.prepare("SELECT path FROM projects WHERE id = ?").get(projectId) as { path: string | null } | undefined;
    if (!project || !project.path) {
      throw new Error(`Project path not found for project: ${projectId}`);
    }
    filePath = folder
      ? assertPathInside(project.path, join(folder, filename))
      : assertPathInside(project.path, filename);
    storageType = "reference";
  } else {
    throw new Error(`Unknown destination: ${destination}`);
  }

  // Serialise against any concurrent write to (or watcher event for) the
  // same file path. Without this, a chokidar `add` fired during the
  // disk-write window can interleave its own INSERT with this function's
  // UPSERT, and the FTS index can land with the watcher's interpretation
  // of the file (no tags, default title) instead of the caller's.
  return withLock(fileLockKey(filePath), async () => {
  // Stash pre-existing content (if any) so we can fully restore on a
  // DB-txn failure — otherwise writeFileSync below would leave the
  // caller's content sitting under a row that points elsewhere.
  let preExistingContent: Buffer | null = null;
  if (storageType === "reference" && existsSync(filePath)) {
    try {
      preExistingContent = readFileSync(filePath);
    } catch (e) {
      console.warn("createFile: failed to stash pre-existing content for rollback:", e);
    }
  }
  // Auto-repair profile.md — insert missing required sections.
  const isProfile = destination === "knowledge" && filePath === join(dataDir, profileRelPath());
  let repairedSections: string[] | undefined;
  if (isProfile) {
    let { content: repairedContent, repaired } = repairProfile(content);
    repairedSections = repaired;
    content = repairedContent;
  }
  if (format === "html" && !skipHtmlSanitize) content = await sanitizeHtml(content);
  if (storageType === "reference") {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, "utf8");
  }
  const contentHash = computeHash(content);

  const contentClass = computeContentClass({ storageType, path: filePath, dataDir });

  // ON CONFLICT(path) absorbs the watcher's stub row if chokidar's `add` won the race.
  const upsertStmt = db.prepare(`
    INSERT INTO files (path, title, project_id, storage_type, content_class, source_path, content_hash, content)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      title = excluded.title,
      project_id = excluded.project_id,
      storage_type = excluded.storage_type,
      content_class = excluded.content_class,
      source_path = excluded.source_path,
      content_hash = excluded.content_hash,
      content = excluded.content,
      updated_at = datetime('now')
  `);
  const getIdByPathStmt = db.prepare("SELECT id FROM files WHERE path = ?");
  const insertTagStmt = db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)");
  const getTagStmt = db.prepare("SELECT id FROM tags WHERE name = ?");
  const linkTagStmt = db.prepare("INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)");
  const deleteFtsStmt = db.prepare("DELETE FROM fts_index WHERE rowid = ?");
  const ftsStmt = db.prepare("INSERT INTO fts_index (rowid, title, content) VALUES (?, ?, ?)");
  // gid depends on the auto-generated integer PK, so it is stamped via UPDATE
  // inside the same transaction (matching the migration-013 backfill convention).
  const setGidStmt = db.prepare("UPDATE files SET gid = ? WHERE id = ?");

  // Snapshot for rollback — upsert may overwrite an existing row.
  const priorRow = db
    .prepare("SELECT id, title, project_id, storage_type, content_class, source_path, content_hash, content, updated_at FROM files WHERE path = ?")
    .get(filePath) as
    | { id: number; title: string; project_id: number | null; storage_type: string; content_class: string | null; source_path: string | null; content_hash: string; content: string | null; updated_at: string }
    | undefined;

  let fileId: number;
  try {
    fileId = db.transaction(() => {
      upsertStmt.run(filePath, title, projectId || null, storageType, contentClass, sourcePath || null, contentHash, content);
      const row = getIdByPathStmt.get(filePath) as { id: number } | undefined;
      if (!row) throw new Error(`createFile: row missing after upsert for ${filePath}`);
      const id = row.id;

      // Assign the global id now that the integer PK is known. Done in-
      // transaction so the row is never committed with a NULL gid; also
      // corrects a watcher stub row that this upsert just absorbed.
      const gid = formatGid(id, getMachineId());
      setGidStmt.run(gid, id);

      // Snapshot revision for local files
      if (storageType === "local") {
        createRevision(db, {
          fileId: id,
          content,
          message: `Create context file: ${title}`,
        });
      }

      if (tags.length > 0) {
        for (const tagName of tags) {
          insertTagStmt.run(tagName);
          const tag = getTagStmt.get(tagName) as { id: number } | undefined;
          if (!tag) continue;
          linkTagStmt.run(id, tag.id);
        }
      }

      // Replace FTS in case the watcher inserted first.
      deleteFtsStmt.run(id);
      ftsStmt.run(id, title, content);
      try { syncFileChunks(id, title, content); } catch {}

      // Enqueue the outbound op atomically with the write (spec 1.3). No-op
      // while applying a remote op (echo suppression, spec 1.4). base_version
      // is null for a create (no prior version to base against, spec 1.3).
      enqueueFileOp({
        gid,
        kind: "file.create",
        origin: getMachineId(),
        base_version: null,
        payload: {
          path: filePath,
          rel_path: toRelPath(filePath) ?? undefined,
          title,
          project_gid: gidOfRow("projects", projectId || null),
          storage_type: storageType,
          content_class: contentClass,
          source_path: sourcePath || null,
          content,
          content_hash: contentHash,
          tags,
        },
        created_at: Date.now(),
      });
      return id;
    })();
  } catch (dbError) {
    if (storageType === "reference") {
      if (preExistingContent !== null) {
        try { writeFileSync(filePath, preExistingContent as any); } catch (e) {
          console.error("createFile: failed to restore pre-existing content after DB error:", e);
        }
      } else {
        try { unlinkSync(filePath); } catch {}
      }
    }
    // Roll DB back to priorRow (if any) or delete the freshly-inserted row.
    try {
      if (priorRow) {
        db.prepare(
          "UPDATE files SET title=?, project_id=?, storage_type=?, content_class=?, source_path=?, content_hash=?, content=?, updated_at=? WHERE id=?"
        ).run(priorRow.title, priorRow.project_id, priorRow.storage_type, priorRow.content_class, priorRow.source_path, priorRow.content_hash, priorRow.content ?? null, priorRow.updated_at, priorRow.id);
      } else {
        db.prepare("DELETE FROM files WHERE path = ?").run(filePath);
      }
    } catch (e) {
      console.error("createFile: failed to roll back DB row after error:", e);
    }
    throw dbError;
  }

  const fileRecord = db.prepare("SELECT * FROM files WHERE id = ?").get(fileId) as FileRecord;

  // Reference files version against their project's own git, not the data dir.
  let gitWarning: string | undefined;
  if (storageType === "reference") {
    try {
      let repoDir = dataDir;
      if (projectId) {
        const project = db.prepare("SELECT path FROM projects WHERE id = ?").get(projectId) as { path: string | null } | undefined;
        if (project?.path) repoDir = project.path;
      }
      await commitFile(repoDir, filePath, `Create context file: ${title}`);
    } catch (error) {
      gitWarning = error instanceof Error ? error.message : String(error);
      console.warn("Git auto-commit failed during creation:", error);
    }
  }

  return {
    ...fileRecord,
    content,
    ...(gitWarning ? { git_warning: gitWarning } : {}),
  };
  });
}

/**
 * Read a file by ID
 */
export function readFile(id: number): FileRecordWithContent {
  const db = getDatabase();

  const fileRecord = db.prepare("SELECT * FROM files WHERE id = ?").get(id) as FileRecord | undefined;
  if (!fileRecord) {
    throw new Error(`File not found: ${id}`);
  }

  let content: string;
  if (fileRecord.storage_type === "local" && fileRecord.content !== undefined && fileRecord.content !== null) {
    content = fileRecord.content;
  } else {
    content = readFileSync(fileRecord.path, "utf8");
  }

  return {
    ...fileRecord,
    content,
  };
}

/**
 * Update file content
 */
export async function updateFile(id: number, content: string, dataDir: string): Promise<FileRecordWithContent> {
  const db = getDatabase();

  const fileRecord = db.prepare("SELECT * FROM files WHERE id = ?").get(id) as FileRecord | undefined;
  if (!fileRecord) {
    throw new Error(`File not found: ${id}`);
  }

  // Same path-keyed lock as createFile — serialises against the watcher
  // so a chokidar `change` fired mid-write can't run its own UPDATE +
  // FTS rebuild interleaved with ours.
  return withLock(fileLockKey(fileRecord.path), async () => {
  if (fileRecord.storage_type === "reference") {
    try {
      if (lstatSync(fileRecord.path).isSymbolicLink()) {
        throw new Error(`Refusing to update symlink: ${fileRecord.path}`);
      }
    } catch (e: any) {
      if (e?.code !== "ENOENT") throw e;
    }
    if (fileRecord.project_id === null) {
      assertAbsolutePathInside(join(dataDir, "knowledge"), fileRecord.path);
    } else {
      const proj = db.prepare("SELECT path FROM projects WHERE id = ?").get(fileRecord.project_id) as
        | { path: string | null }
        | undefined;
      if (!proj?.path) {
        throw new Error(`Refusing to update reference file without owning project path: ${fileRecord.path}`);
      }
      assertAbsolutePathInside(proj.path, fileRecord.path);
    }
  }
  // Stash pre-existing content so we can restore the disk file if the DB
  // transaction below fails — otherwise the new bytes would sit on disk
  // under a row whose content_hash and FTS index still reflect the old
  // content, leaving permanent drift.
  let preExistingContent: Buffer | null = null;
  if (fileRecord.storage_type === "reference" && existsSync(fileRecord.path)) {
    try {
      preExistingContent = readFileSync(fileRecord.path);
    } catch (e) {
      console.warn("updateFile: failed to stash pre-existing content for rollback:", e);
    }
  }
  if (fileRecord.path.endsWith(".html")) content = await sanitizeHtml(content);
  if (fileRecord.storage_type === "reference") {
    writeFileSync(fileRecord.path, content, "utf8");
  }
  const contentHash = computeHash(content);

  // Atomic so a partial failure can't leave the FTS index pointing at stale content.
  const updateStmt = db.prepare(`
    UPDATE files
    SET content = ?, content_hash = ?, updated_at = datetime('now')
    WHERE id = ?
  `);
  const deleteFtsStmt = db.prepare("DELETE FROM fts_index WHERE rowid = ?");
  const insertFtsStmt = db.prepare("INSERT INTO fts_index (rowid, title, content) VALUES (?, ?, ?)");

  // Read the record's gid (not recomputed): a locally-edited REMOTE file keeps
  // its remote origin in the gid, so the outbound op must carry that identity.
  const gid = fileRecord.gid ?? formatGid(fileRecord.id, getMachineId());

  try {
    db.transaction(() => {
      updateStmt.run(content, contentHash, id);
      deleteFtsStmt.run(id);
      insertFtsStmt.run(id, fileRecord.title, content);
      try { syncFileChunks(id, fileRecord.title, content); } catch {}

      // Snapshot revision for local files
      if (fileRecord.storage_type === "local") {
        createRevision(db, {
          fileId: id,
          content,
          message: `Update context file: ${fileRecord.title}`,
        });
      }

      // Enqueue the outbound op atomically with the write (spec 1.3); no-op
      // while applying a remote op (echo suppression, spec 1.4).
      enqueueFileOp({
        gid,
        kind: "file.update",
        origin: getMachineId(),
        base_version: 0,
        payload: {
          path: fileRecord.path,
          rel_path: toRelPath(fileRecord.path) ?? undefined,
          title: fileRecord.title,
          content,
          content_hash: contentHash,
        },
        created_at: Date.now(),
      });
    })();
  } catch (dbError) {
    if (fileRecord.storage_type === "reference" && preExistingContent !== null) {
      try { writeFileSync(fileRecord.path, preExistingContent as any); } catch (e) {
        console.error("updateFile: failed to restore pre-existing content after DB error:", e);
      }
    }
    throw dbError;
  }

  let gitWarning: string | undefined;
  if (fileRecord.storage_type === "reference") {
    try {
      let repoDir = dataDir;
      if (fileRecord.project_id) {
        const project = db.prepare("SELECT path FROM projects WHERE id = ?").get(fileRecord.project_id) as { path: string | null } | undefined;
        if (project?.path) repoDir = project.path;
      }
      await commitFile(repoDir, fileRecord.path, `Update context file: ${fileRecord.title}`);
    } catch (error) {
      gitWarning = error instanceof Error ? error.message : String(error);
      console.warn("Git auto-commit failed during update:", error);
    }
  }

  const updatedRecord = db.prepare("SELECT * FROM files WHERE id = ?").get(id) as FileRecord;
  return {
    ...updatedRecord,
    content,
    ...(gitWarning ? { git_warning: gitWarning } : {}),
  };
  });
}

/**
 * Delete a file. Always removes the DB row; only unlinks from disk when
 * the file is inside `<dataDir>/knowledge/` (project files are never
 * physically deleted — we only un-index).
 *
 * Now also commits the deletion to git so the deleted file doesn't get
 * resurrected by a later `git pull` / restore / stash pop, which then
 * triggers the watcher to re-index it with a fresh row id (making it look
 * like delete silently came back).
 */
export async function deleteFile(id: number, dataDir?: string): Promise<void> {
  const db = getDatabase();

  const file = db.prepare("SELECT path, project_id, storage_type, gid FROM files WHERE id = ?").get(id) as
    | { path: string; project_id: number | null; storage_type: string; gid: string | null }
    | undefined;

  if (!file) {
    throw new Error(`File not found: ${id}`);
  }

  let unlinked = false;
  let filePathResolved = file.path;

  // Only reference files on disk need explicit unlinking/commitDelete if applicable
  if (dataDir && file.storage_type === "reference") {
    const knowledgeRoot = resolve(dataDir, "knowledge");
    filePathResolved = isAbsolute(file.path) ? file.path : resolve(dataDir, file.path);
    const lexInKnowledge =
      filePathResolved === knowledgeRoot ||
      filePathResolved.startsWith(knowledgeRoot + sep);

    if (file.project_id === null && lexInKnowledge) {
      assertAbsolutePathInside(knowledgeRoot, filePathResolved);
      try {
        if (existsSync(filePathResolved)) {
          unlinkSync(filePathResolved);
          unlinked = true;
        }
      } catch (e) {
        console.error("Failed to delete Knowledge Base file from disk:", e);
      }
    }
  }

  // CASCADE handles file_tags + favorites + file_revisions via the files row deletion.
  const deleteFtsStmt = db.prepare("DELETE FROM fts_index WHERE rowid = ?");
  const deleteStmt = db.prepare("DELETE FROM files WHERE id = ?");
  // Read the record's gid (not recomputed) so a REMOTE file's deletion carries
  // the correct identity. Fall back to the local gid if the row pre-dates 013.
  const gid = file.gid ?? formatGid(id, getMachineId());
  db.transaction(() => {
    // Enqueue the outbound op atomically with the write (spec 1.3); no-op
    // while applying a remote op (echo suppression, spec 1.4).
    enqueueFileOp({
      gid,
      kind: "file.delete",
      origin: getMachineId(),
      base_version: 0,
      payload: { path: file.path, rel_path: toRelPath(file.path) ?? undefined },
      created_at: Date.now(),
    });
    deleteFtsStmt.run(id);
    deleteStmt.run(id);
  })();

  // Commit the deletion to git if it was on disk
  if (unlinked && dataDir && file.storage_type === "reference") {
    try {
      await commitDelete(dataDir, filePathResolved, `Delete context file: ${basename(filePathResolved)}`);
    } catch (e) {
      console.warn("Failed to commit KB file deletion to git:", e);
    }
  }
}

/**
 * Create a new folder in a project
 */
export function createFolder(projectPath: string, folderName: string, opts?: { dataDir?: string }): string {
  const fullPath = assertPathInside(projectPath, folderName);
  const db = getDatabase();
  if (opts?.dataDir) {
    const knowledgeDir = resolve(opts.dataDir, "knowledge");
    if (resolve(projectPath) === knowledgeDir) {
      validateKnowledgeWrite(folderName, "folder");
      // Record virtual folder in SQLite
      try {
        db.prepare("INSERT OR IGNORE INTO virtual_folders (path) VALUES (?)").run(folderName);
      } catch {}
      return fullPath;
    }
  }
  mkdirSync(fullPath, { recursive: true });
  return fullPath;
}

/**
 * Delete a folder (recursive)
 */
export function deleteFolder(projectPath: string, folderName: string, opts?: { dataDir?: string }): void {
  const fullPath = assertPathInside(projectPath, folderName);
  const db = getDatabase();
  if (opts?.dataDir) {
    const knowledgeDir = resolve(opts.dataDir, "knowledge");
    if (resolve(projectPath) === knowledgeDir) {
      const segments = folderName.split(/[/\\]/).filter(Boolean);
      if (segments.length <= 1) {
        throw new Error(`Cannot delete root knowledge folder '${folderName}'.`);
      }
      try {
        db.prepare("DELETE FROM virtual_folders WHERE path = ? OR path LIKE ?").run(folderName, `${folderName}/%`);
        // Also cascade delete files inside this virtual folder from SQLite, fts_index, and enqueue outbox ops
        const pattern = `${knowledgeDir}/${folderName}/%`;
        const patternWin = `${knowledgeDir}\\${folderName}\\%`;
        const matchingFiles = db
          .prepare("SELECT id, path, gid FROM files WHERE path LIKE ? OR path LIKE ?")
          .all(pattern, patternWin) as Array<{ id: number; path: string; gid: string | null }>;

        db.transaction(() => {
          for (const mf of matchingFiles) {
            const gid = mf.gid ?? formatGid(mf.id, getMachineId());
            enqueueFileOp({
              gid,
              kind: "file.delete",
              origin: getMachineId(),
              base_version: 0,
              payload: { path: mf.path, rel_path: toRelPath(mf.path) ?? undefined },
              created_at: Date.now(),
            });
            db.prepare("DELETE FROM fts_index WHERE rowid = ?").run(mf.id);
            db.prepare("DELETE FROM files WHERE id = ?").run(mf.id);
          }
        })();
      } catch {}
    }
  }
  if (existsSync(fullPath)) {
    rmSync(fullPath, { recursive: true, force: true });
  }
}

/**
 * List files with optional filters
 */
export function listFiles(opts: ListFilesOptions): FileRecord[] {
  const db = getDatabase();
  const { filters } = opts;

  let sql =
    filters?.include_content === false
      ? `SELECT id, path, title, project_id, storage_type, content_class, source_path, content_hash, gid, created_at, updated_at,
                CASE
                  WHEN content IS NOT NULL THEN LENGTH(CAST(content AS BLOB))
                  ELSE (SELECT LENGTH(CAST(content AS BLOB)) FROM fts_index WHERE rowid = files.id)
                END AS content_bytes,
                CASE
                  WHEN content IS NOT NULL THEN LENGTH(content)
                  ELSE (SELECT LENGTH(content) FROM fts_index WHERE rowid = files.id)
                END AS content_chars
         FROM files WHERE 1=1`
      : "SELECT * FROM files WHERE 1=1";
  const params: any[] = [];

  if (filters) {
    if (filters.project_id !== undefined) {
      if (filters.project_id === null) {
        sql += " AND project_id IS NULL";
      } else {
        sql += " AND project_id = ?";
        params.push(filters.project_id);
      }
    }

    if (filters.storage_type !== undefined) {
      sql += " AND storage_type = ?";
      params.push(filters.storage_type);
    }

    if (filters.content_class !== undefined) {
      if (filters.content_class === null) {
        sql += " AND content_class IS NULL";
      } else {
        sql += " AND content_class = ?";
        params.push(filters.content_class);
      }
    }

    if (filters.favorite !== undefined && filters.favorite) {
      sql += " AND EXISTS (SELECT 1 FROM favorites WHERE favorites.file_id = files.id)";
    }

    if (filters.tag !== undefined) {
      sql += ` AND EXISTS (
        SELECT 1 FROM file_tags
        JOIN tags ON tags.id = file_tags.tag_id
        WHERE file_tags.file_id = files.id AND tags.name = ?
      )`;
      params.push(filters.tag);
    }

    if (filters.untagged === true) {
      sql += " AND NOT EXISTS (SELECT 1 FROM file_tags WHERE file_tags.file_id = files.id)";
    }

    if (filters.path !== undefined) {
      sql += " AND path = ?";
      params.push(filters.path);
    }

    if (filters.folder !== undefined) {
      // Match both separator conventions so POSIX callers still match Windows on-disk paths.
      const folderPosix = filters.folder.replace(/\\/g, "/");
      const folderWin = filters.folder.replace(/\//g, "\\");
      const segmentPosix = escapeLike(folderPosix);
      const segmentWin = escapeLike(folderWin);
      const bs = "\\\\"; // literal backslash separator inside the pattern
      if (filters.project_path) {
        // Scope to files under the given project root.
        const rootRaw = escapeLike(filters.project_path);
        const rootWin = escapeLike(filters.project_path.replace(/\//g, "\\"));
        sql += " AND (path LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')";
        params.push(`${rootRaw}/${segmentPosix}/%`);
        params.push(`${rootWin}${bs}${segmentWin}${bs}%`);
      } else {
        // Original behaviour: match any path segment named like folder.
        sql += " AND (path LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')";
        params.push(`%/${segmentPosix}/%`);
        params.push(`%${bs}${segmentWin}${bs}%`);
      }
    }
  }

  sql += " ORDER BY updated_at DESC";

  if (filters?.limit !== undefined) {
    sql += " LIMIT ?";
    params.push(filters.limit);
  }

  if (filters?.offset !== undefined) {
    sql += " OFFSET ?";
    params.push(filters.offset);
  }

  const stmt = db.prepare(sql);
  return stmt.all(...params) as FileRecord[];
}

/**
 * Move a file to a new path.
 *
 * `newPath` must resolve INSIDE the file's owning project (or under
 * `knowledge/` for KB files). Without this guard a caller could move a file
 * over arbitrary paths the server process can write — the MCP layer enforced
 * this externally, but the core library API is shared with the web app and
 * future tools that may forget.
 */
export function moveFile(id: number, newPath: string, dataDir?: string): FileRecord {
  const db = getDatabase();

  const fileRecord = db.prepare("SELECT * FROM files WHERE id = ?").get(id) as FileRecord | undefined;
  if (!fileRecord) {
    throw new Error(`File not found: ${id}`);
  }

  if (typeof newPath !== "string" || newPath.length === 0 || newPath.includes("\0")) {
    throw new Error(`moveFile: invalid newPath`);
  }
  if (!isAbsolute(newPath)) {
    throw new Error(`moveFile: newPath must be absolute`);
  }

  // Path containment: newPath must be under the project's root (or the KB
  // knowledge dir for project_id=NULL). assertPathInside enforces this AND
  // resolves traversal segments, so `..` can't escape.
  let allowedRoot: string | null = null;
  if (fileRecord.project_id) {
    const proj = db.prepare("SELECT path FROM projects WHERE id = ?").get(fileRecord.project_id) as { path: string | null } | undefined;
    if (proj?.path) allowedRoot = proj.path;
  } else if (dataDir) {
    allowedRoot = join(dataDir, "knowledge");
  }
  if (allowedRoot) {
    assertAbsolutePathInside(allowedRoot, newPath);
  }
  if (!fileRecord.project_id && dataDir) {
    const knowledgeDir = resolve(dataDir, "knowledge");
    const newRel = relative(knowledgeDir, resolve(newPath));
    // In-place rename inside a legacy off-spec bucket stays allowed — matches "migrate at your own pace".
    const srcRel = relative(knowledgeDir, resolve(fileRecord.path));
    const topOf = (p: string) => p.split(/[/\\]/).filter(Boolean)[0] ?? "";
    const ALLOWED_TOP = new Set(["journal", "knowledge", "mermaid", "html"]);
    const srcTop = topOf(srcRel);
    const newTop = topOf(newRel);
    const isSameLegacyBucket = srcTop && !ALLOWED_TOP.has(srcTop) && srcTop === newTop;
    if (!isSameLegacyBucket) {
      validateKnowledgeWrite(newRel, "file");
    }
  }

  const oldPath = fileRecord.path;
  if (fileRecord.storage_type === "reference") {
    try {
      if (lstatSync(oldPath).isSymbolicLink()) {
        throw new Error(`moveFile: refusing to move symlink: ${oldPath}`);
      }
    } catch (e: any) {
      if (e?.code !== "ENOENT") throw e;
    }
    if (allowedRoot) {
      assertAbsolutePathInside(allowedRoot, oldPath);
    }
    if (newPath !== oldPath && existsSync(newPath)) {
      throw new Error(`moveFile: destination already exists: ${newPath}`);
    }
    mkdirSync(dirname(newPath), { recursive: true });
    try {
      renameSync(oldPath, newPath);
    } catch (err: any) {
      if (err?.code === "EXDEV") {
        // Cross-device move (e.g. Docker bind mount → tmpfs). renameSync can't
        // span devices on POSIX; fall back to copy + unlink, atomic on the
        // destination via .tmp + rename trick.
        const tmpDest = `${newPath}.${process.pid}.${Date.now()}.tmp`;
        try {
          const buf = readFileSync(oldPath);
          writeFileSync(tmpDest, buf);
          renameSync(tmpDest, newPath);
          unlinkSync(oldPath);
        } catch (copyErr) {
          try { if (existsSync(tmpDest)) unlinkSync(tmpDest); } catch {}
          try { if (existsSync(newPath) && !existsSync(oldPath)) renameSync(newPath, oldPath); } catch {}
          throw copyErr;
        }
      } else {
        throw err;
      }
    }
  }

  // Only touch content_class when dataDir is known — otherwise preserve the existing value rather than silently wiping it to null.
  try {
    // Read the record's gid (not recomputed) so a REMOTE file's move carries
    // the correct identity. Fall back to the local gid if the row pre-dates 013.
    const gid = fileRecord.gid ?? formatGid(id, getMachineId());
    let newContentClass: string | null = null;
    if (dataDir) {
      newContentClass = computeContentClass({ storageType: fileRecord.storage_type, path: newPath, dataDir });
    }
    // Enqueue the op atomically with the path UPDATE (spec 1.3): if the UPDATE
    // throws, the op rolls back too and the catch below reverts the disk rename.
    // No-op while applying a remote op (echo suppression, spec 1.4).
    db.transaction(() => {
      if (dataDir) {
        db.prepare("UPDATE files SET path = ?, content_class = ?, updated_at = datetime('now') WHERE id = ?").run(newPath, newContentClass, id);
      } else {
        db.prepare("UPDATE files SET path = ?, updated_at = datetime('now') WHERE id = ?").run(newPath, id);
      }
      enqueueFileOp({
        gid,
        kind: "file.move",
        origin: getMachineId(),
        base_version: 0,
        payload: {
          from: oldPath,
          to: newPath,
          rel_from: toRelPath(oldPath) ?? undefined,
          rel_to: toRelPath(newPath) ?? undefined,
          ...(newContentClass !== null ? { content_class: newContentClass } : {}),
        },
        created_at: Date.now(),
      });
    })();
  } catch (e) {
    if (fileRecord.storage_type === "reference") {
      try { renameSync(newPath, oldPath); } catch (rollbackErr) {
        throw new Error(
          `moveFile failed and rollback also failed; disk and DB are out of sync. ` +
          `update error: ${(e as any)?.message ?? e}; rollback error: ${(rollbackErr as any)?.message ?? rollbackErr}`
        );
      }
    }
    throw e;
  }

  const updatedRecord = db.prepare("SELECT * FROM files WHERE id = ?").get(id) as FileRecord;
  return updatedRecord;
}

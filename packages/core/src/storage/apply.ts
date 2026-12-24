/**
 * Remote-op application + echo suppression — Phase 3 (storage/03-outbox).
 *
 * When a remote op (pulled from the sync server by the Phase 4 sync loop) is
 * applied to THIS machine's local store, it must NOT itself enqueue a new
 * outbound op — otherwise the change would echo back to the server and loop
 * forever. This module owns the in-memory half of that guarantee (spec 1.4):
 *
 *   LAYER 1 (in-memory, this module) — `applyRemoteOp` runs its whole body
 *   inside an `AsyncLocalStorage` scope tagged `{ remote: true }`. Every write
 *   routine (createFile / updateFile / addTags / ...) checks `inRemoteApply()`
 *   and, when true, persists its change to DB + disk but SKIPS `enqueueOp`.
 *   Because `AsyncLocalStorage` propagates across `await`s, the tag is visible
 *   to every routine reached during the apply, including nested ones.
 *
 *   LAYER 2 (disk, the watcher) — when a remote apply touches a file on disk,
 *   chokidar fires. The watcher compares the file's SHA-256 against
 *   `files.content_hash`; because the apply updates the hash in the DB before
 *   writing the file, the watcher sees hash-equality and aborts without
 *   enqueueing an echo op. (Owned by watcher/index.ts, not this module.)
 *
 * M58 implements the complete `applyRemoteOp` dispatch and write logic for
 * all 15 {@link OpKind}s, executing all local writes within `applyScope`.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync, mkdirSync, rmSync, existsSync, renameSync } from "node:fs";
import { getDataDir } from "../util/paths.js";
import { dirname, basename, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import type { Database } from "../db/sqlite.js";
import { parseOp, type Op } from "./op.js";
import { getDatabase } from "../db/index.js";
import { assertAbsolutePathInside, withLock, fileLockKey } from "../util/safety.js";
import { createRevision } from "../revisions/index.js";
import { acquireSyncLock, releaseSyncLock, withSyncLock, type WithSyncLockOptions } from "./locks.js";
import { addTags, removeTags, setFavorite, unregisterProject } from "../metadata/index.js";
import { syncFileChunks } from "../retrieval/chunker.js";
import {
  createEntity,
  updateEntity,
  deleteEntity,
  linkEntities,
  unlinkEntities,
  createEvent,
  updateEvent,
  deleteEvent,
} from "../calendar/repository.js";
import { upsertJournalMeta } from "../journal/repository.js";
import { isSyncablePath, resolveSyncPath } from "./paths.js";
import { UnappliableOpError } from "./errors.js";
import { registerPathConflict } from "./conflicts.js";
import { isDailyJournalPath, mergeJournalInto } from "./journal-merge.js";

/**
 * Options for {@link applyRemoteOp}.
 */
export interface ApplyRemoteOpOptions {
  db?: Database;
  lockTimeoutMs?: number;
  lockRetryIntervalMs?: number;
  lockLeaseMs?: number;
}

/**
 * The store carried by the remote-apply scope. `remote` is the literal `true`:
 * the scope only ever exists while a remote op is being applied, so a defined
 * store already means "we are in a remote apply". The boolean is kept explicit
 * so write routines can read `applyScope.getStore()?.remote` exactly as the
 * spec (1.4) writes it.
 */
export interface ApplyScopeStore {
  remote: true;
}

/**
 * The AsyncLocalStorage that tags an execution context as a remote apply.
 *
 * Exported by name so callers and tests can use it exactly as the spec does —
 * `applyScope.run({ remote: true }, fn)` / `applyScope.getStore()?.remote` — but
 * prefer {@link runInApplyScope} (to enter) and {@link inRemoteApply} (to check).
 * `getStore()` returns the store inside a scope and `undefined` outside one.
 */
export const applyScope = new AsyncLocalStorage<ApplyScopeStore>();

/**
 * Run `fn` inside a remote-apply scope. The `{ remote: true }` store is visible
 * to `fn` and to every promise `fn` (transitively) awaits, via
 * {@link inRemoteApply}.
 *
 * Returns whatever `fn` returns, so callers can `await runInApplyScope(async ()
 * => {...})`. The store type is fixed to `{ remote: true }` — this scope is only
 * ever entered for a remote apply (a local write never runs in it).
 */
export function runInApplyScope<T>(fn: () => T): T {
  return applyScope.run({ remote: true }, fn);
}

/**
 * True iff the current execution context is a remote apply.
 *
 * This is the check every write routine inserts before `enqueueOp` (M54–M57):
 * when a change was driven by a remote op rather than a local user/agent edit,
 * the routine persists it to DB + disk but must NOT enqueue an outbound op.
 * Outside a scope — the normal local-write path — this is `false`.
 */
export function inRemoteApply(): boolean {
  return applyScope.getStore()?.remote === true;
}

/** Compute SHA-256 hash of content string. */
function computeHash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Resolve a project's local id from its gid (null when absent or unset). */
function localProjectId(db: Database, gid: unknown): number | null {
  if (typeof gid !== "string" || gid === "") return null;
  const row = db.prepare("SELECT id FROM projects WHERE gid = ?").get(gid) as { id: number } | undefined;
  return row?.id ?? null;
}

/** Resolve an entity's local id from its gid, or throw so the pull skips the op. */
function requireEntityId(db: Database, gid: unknown, what: string): number {
  const row =
    typeof gid === "string"
      ? (db.prepare("SELECT id FROM calendar_entities WHERE gid = ?").get(gid) as { id: number } | undefined)
      : undefined;
  if (!row) throw new UnappliableOpError(`${what} references an entity this machine does not have`);
  return row.id;
}

/** Resolve a file's local id from the op gid, or throw so the pull skips the op. */
function requireFileId(db: Database, op: Op): number {
  const row = db.prepare("SELECT id FROM files WHERE gid = ?").get(op.gid) as { id: number } | undefined;
  if (!row) throw new UnappliableOpError(`${op.kind} for unknown file ${op.gid}`);
  return row.id;
}

/**
 * Apply a remote {@link Op} to the local store.
 *
 * Validates the op (fail closed — a malformed op is never applied) and runs
 * the per-kind dispatch inside the remote-apply scope, so every write reached
 * during the apply is echo-suppressed (layer 1).
 *
 * Acquires a cross-process advisory lock on `sync_locks(gid)` for the duration
 * of the apply to guarantee two-process concurrency safety (spec 1.5).
 *
 * For file mutations, updates the DB content_hash before writing to disk,
 * satisfying the layer-2 watcher hash gating guarantee (spec 1.4).
 *
 * @throws if `op` is not a well-formed Op (per {@link parseOp}).
 */
export async function applyRemoteOp(
  op: Op,
  dbOrOptions?: Database | ApplyRemoteOpOptions,
): Promise<void> {
  const normalized = parseOp(op);
  if (normalized === null) {
    throw new Error("applyRemoteOp: refusing to apply a malformed op");
  }

  const options: ApplyRemoteOpOptions =
    dbOrOptions && typeof dbOrOptions === "object" && "prepare" in dbOrOptions
      ? { db: dbOrOptions as Database }
      : ((dbOrOptions as ApplyRemoteOpOptions) ?? {});

  const db = options.db ?? getDatabase();

  await withSyncLock(
    normalized.gid,
    async () => {
      // Echo suppression, layer 1 (spec 1.4): every write reached below sees
      // inRemoteApply() === true and skips enqueueOp.
      await runInApplyScope(async () => {
        await dispatchOp(normalized, db);
      });
    },
    {
      db,
      leaseMs: options.lockLeaseMs,
      timeoutMs: options.lockTimeoutMs,
      retryIntervalMs: options.lockRetryIntervalMs,
    },
  );
}

/**
 * Per-kind application dispatch — routes each {@link OpKind} to its local write handler.
 */
async function dispatchOp(op: Op, db: Database): Promise<void> {
  switch (op.kind) {
    case "file.create":
      return applyFileCreate(op, db);
    case "file.update":
      return applyFileUpdate(op, db);
    case "file.delete":
      return applyFileDelete(op, db);
    case "file.move":
      return applyFileMove(op, db);
    case "folder.create":
      return applyFolderCreate(op, db);
    case "folder.delete":
      return applyFolderDelete(op, db);
    case "tag.set":
      return applyTagSet(op, db);
    case "favorite.set":
      return applyFavoriteSet(op, db);
    case "project.register":
      return applyProjectRegister(op, db);
    case "project.unregister":
      return applyProjectUnregister(op, db);
    case "calendar.entity.upsert":
      return applyCalendarEntityUpsert(op, db);
    case "calendar.event.upsert":
      return applyCalendarEventUpsert(op, db);
    case "calendar.link.upsert":
      return applyCalendarLinkUpsert(op, db);
    case "journal.meta.upsert":
      return applyJournalMetaUpsert(op, db);
    default: {
      const exhaustiveCheck: never = op.kind;
      throw new Error(`applyRemoteOp: unhandled kind "${exhaustiveCheck}"`);
    }
  }
}

// ---------------------------------------------------------------------------
// File Op Handlers
// ---------------------------------------------------------------------------

/** A remote file for an unknown gid landing on a path another local file owns is parked as a conflict, never merged. */
function parkIfPathTaken(op: Op, db: Database, path: string, content: string): boolean {
  if (db.prepare("SELECT 1 FROM files WHERE gid = ?").get(op.gid) !== undefined) return false;
  const owner = db.prepare("SELECT id, gid FROM files WHERE path = ?").get(path) as
    | { id: number; gid: string | null }
    | undefined;
  if (!owner || owner.gid === null || owner.gid === op.gid) return false;
  // Two machines each opened today's journal: keep one row and union the entries.
  if (isDailyJournalPath(path)) {
    mergeJournalInto(db, owner.gid, path, content);
    return true;
  }
  registerPathConflict({ remoteOp: op, localFileId: owner.id, localPath: path, remoteContent: content }, db);
  return true;
}

const ALLOWED_SYNC_ROOTS = new Set(["knowledge", "projects", "reports"]);

/** Validate a strict child path inside an allowed sync subtree of the data dir (rejects root, control files, traversal, and symlinks). */
function assertStrictDataDirPath(target: string): string {
  const base = resolve(getDataDir());
  let checked: string;
  try {
    checked = assertAbsolutePathInside(base, target);
  } catch (err) {
    throw new UnappliableOpError(`unsafe path in remote op: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (checked === base) {
    throw new UnappliableOpError("remote op targets the data directory itself");
  }
  const rel = relative(base, checked);
  const segments = rel.split(sep).filter(Boolean);
  if (segments.length < 2 || !ALLOWED_SYNC_ROOTS.has(segments[0])) {
    throw new UnappliableOpError(`remote op path outside allowed sync roots: ${rel}`);
  }
  return checked;
}

async function applyFileCreate(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    path?: string;
    title?: string;
    rel_path?: string;
    project_gid?: string | null;
    storage_type?: string;
    content_class?: string | null;
    source_path?: string | null;
    content?: string;
    content_hash?: string;
    tags?: string[];
  };

  if (typeof payload.path !== "string" || !payload.path) {
    throw new Error(`applyRemoteOp: file.create missing path in payload for gid ${op.gid}`);
  }
  const filePath = assertStrictDataDirPath(resolveSyncPath(payload.path, payload.rel_path));
  const projectId = localProjectId(db, payload.project_gid);
  if (parkIfPathTaken(op, db, filePath, typeof payload.content === "string" ? payload.content : "")) return;
  const content = typeof payload.content === "string" ? payload.content : "";
  const contentHash = payload.content_hash ?? computeHash(content);
  const title = payload.title ?? basename(filePath);
  const storageType =
    payload.storage_type === "reference" || payload.storage_type === "backup"
      ? payload.storage_type
      : "local";
  const contentClass = payload.content_class ?? null;

  await withLock(fileLockKey(filePath), async () => {
    let fileId: number;
    db.transaction(() => {
      const existing = db
        .prepare("SELECT id, path FROM files WHERE gid = ? OR (path = ? AND gid IS NULL)")
        .get(op.gid, filePath) as { id: number; path: string } | undefined;

      if (existing) {
        db.prepare(`
          UPDATE files SET
            path = ?,
            title = ?,
            project_id = ?,
            storage_type = ?,
            content_class = ?,
            source_path = ?,
            content_hash = ?,
            content = ?,
            gid = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(
          filePath,
          title,
          projectId,
          storageType,
          contentClass,
          payload.source_path ?? null,
          contentHash,
          content,
          op.gid,
          existing.id,
        );
        fileId = existing.id;
      } else {
        const result = db.prepare(`
          INSERT INTO files (path, title, project_id, storage_type, content_class, source_path, content_hash, content, gid)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          filePath,
          title,
          projectId,
          storageType,
          contentClass,
          payload.source_path ?? null,
          contentHash,
          content,
          op.gid,
        );
        fileId = Number(result.lastInsertRowid);
      }

      if (storageType === "local") {
        createRevision(db, {
          fileId,
          content,
          message: `Remote apply: create ${title}`,
        });
      }

      db.prepare("DELETE FROM fts_index WHERE rowid = ?").run(fileId);
      db.prepare("INSERT INTO fts_index (rowid, title, content) VALUES (?, ?, ?)").run(
        fileId,
        title,
        content,
      );
      try { syncFileChunks(fileId, title, content, { db }); } catch {}

      if (Array.isArray(payload.tags) && payload.tags.length > 0) {
        for (const tagName of payload.tags) {
          db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(tagName);
          const tag = db.prepare("SELECT id FROM tags WHERE name = ?").get(tagName) as
            | { id: number }
            | undefined;
          if (tag) {
            db.prepare("INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)").run(
              fileId,
              tag.id,
            );
          }
        }
      }
    }).immediate();

    // Write to disk for reference storage or when in knowledge/ (mirroring)
    assertStrictDataDirPath(filePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, content, "utf8");
  });
}

async function applyFileUpdate(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    path?: string;
    rel_path?: string;
    title?: string;
    content?: string;
    content_hash?: string;
  };

  const payloadPath =
    typeof payload.path === "string" && payload.path ? resolveSyncPath(payload.path, payload.rel_path) : null;
  const existing = db
    .prepare("SELECT id, path, title, storage_type FROM files WHERE gid = ? OR (path = ? AND gid IS NULL AND ? IS NOT NULL)")
    .get(op.gid, payloadPath, payloadPath) as
    | { id: number; path: string; title: string; storage_type: string }
    | undefined;

  if (payloadPath && parkIfPathTaken(op, db, payloadPath, typeof payload.content === "string" ? payload.content : "")) return;

  const targetPath = payloadPath ?? existing?.path;
  if (!targetPath) {
    throw new Error(
      `applyRemoteOp: cannot apply file.update without path or existing file for gid ${op.gid}`,
    );
  }
  assertStrictDataDirPath(targetPath);

  const content = typeof payload.content === "string" ? payload.content : "";
  const contentHash = payload.content_hash ?? computeHash(content);
  const title = payload.title ?? existing?.title ?? basename(targetPath);

  await withLock(fileLockKey(targetPath), async () => {
    let fileId: number;
    let targetStorageType = "local";
    db.transaction(() => {
      const current = db
        .prepare("SELECT id, path, title, storage_type FROM files WHERE gid = ? OR (path = ? AND gid IS NULL AND ? IS NOT NULL)")
        .get(op.gid, targetPath, targetPath) as
        | { id: number; path: string; title: string; storage_type: string }
        | undefined;
      const fileRecord = current ?? existing;
      if (fileRecord) {
        targetStorageType = fileRecord.storage_type ?? "local";
        db.prepare(`
          UPDATE files SET
            path = ?,
            title = ?,
            content = ?,
            content_hash = ?,
            gid = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(targetPath, title, content, contentHash, op.gid, fileRecord.id);
        fileId = fileRecord.id;
      } else {
        const result = db.prepare(`
          INSERT INTO files (path, title, project_id, storage_type, content_class, source_path, content, content_hash, gid)
          VALUES (?, ?, NULL, 'local', NULL, NULL, ?, ?, ?)
        `).run(targetPath, title, content, contentHash, op.gid);
        fileId = Number(result.lastInsertRowid);
      }

      if (targetStorageType === "local") {
        createRevision(db, {
          fileId,
          content,
          message: `Remote apply: update ${title}`,
        });
      }

      db.prepare("DELETE FROM fts_index WHERE rowid = ?").run(fileId);
      db.prepare("INSERT INTO fts_index (rowid, title, content) VALUES (?, ?, ?)").run(
        fileId,
        title,
        content,
      );
      try { syncFileChunks(fileId, title, content, { db }); } catch {}
    }).immediate();

    // Write to disk after DB update (for reference project files or disk mirrors)
    assertStrictDataDirPath(targetPath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, content, "utf8");
  });
}

async function applyFileDelete(op: Op, db: Database): Promise<void> {
  const existing = db.prepare("SELECT id, path, storage_type FROM files WHERE gid = ?").get(op.gid) as
    | { id: number; path: string; storage_type: string }
    | undefined;
  if (!existing) return;
  await withLock(fileLockKey(existing.path), async () => {
    const syncable = isSyncablePath(existing.path);
    if (syncable) {
      assertStrictDataDirPath(existing.path);
    }
    db.transaction(() => {
      db.prepare("DELETE FROM files WHERE id = ?").run(existing.id);
      db.prepare("DELETE FROM fts_index WHERE rowid = ?").run(existing.id);
    }).immediate();
    if (syncable && existsSync(existing.path)) {
      try {
        rmSync(existing.path, { force: true });
      } catch {}
    }
  });
}

async function applyFileMove(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    from?: string;
    to?: string;
    rel_from?: string;
    rel_to?: string;
    content_class?: string | null;
  };
  if (!payload.from || !payload.to) {
    throw new Error(`applyRemoteOp: file.move requires 'from' and 'to' paths for gid ${op.gid}`);
  }
  const fromPath = resolveSyncPath(payload.from, payload.rel_from);
  const toPath = assertStrictDataDirPath(resolveSyncPath(payload.to, payload.rel_to));

  const existing = db
    .prepare("SELECT id, path, storage_type FROM files WHERE gid = ?")
    .get(op.gid) as { id: number; path: string; storage_type: string } | undefined;
  if (!existing) return;

  await withLock(fileLockKey(fromPath), async () => {
    await withLock(fileLockKey(toPath), async () => {
      const canMoveDisk = existsSync(existing.path) && isSyncablePath(existing.path);
      if (canMoveDisk) {
        assertStrictDataDirPath(existing.path);
      }
      if (existing) {
        db.prepare(`
          UPDATE files SET
            path = ?,
            content_class = COALESCE(?, content_class),
            gid = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(toPath, payload.content_class ?? null, op.gid, existing.id);
      }

      if (canMoveDisk) {
        assertStrictDataDirPath(toPath);
        try {
          mkdirSync(dirname(toPath), { recursive: true });
          renameSync(existing.path, toPath);
        } catch {}
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Folder Op Handlers
// ---------------------------------------------------------------------------

async function applyFolderCreate(op: Op, _db: Database): Promise<void> {
  const payload = op.payload as { path?: string; rel_path?: string };
  mkdirSync(resolveFolderPath(payload), { recursive: true });
}

async function applyFolderDelete(op: Op, _db: Database): Promise<void> {
  const payload = op.payload as { path?: string; rel_path?: string };
  const target = resolveFolderPath(payload);
  if (existsSync(target)) {
    rmSync(target, { recursive: true, force: true });
  }
}

/** Folder ops may only touch a strict subfolder inside an allowed sync root, never the data dir or root itself. */
function resolveFolderPath(payload: { path?: string; rel_path?: string }): string {
  return assertStrictDataDirPath(resolveSyncPath(payload.path, payload.rel_path));
}

// ---------------------------------------------------------------------------
// Metadata Op Handlers (Tags, Favorites, Projects)
// ---------------------------------------------------------------------------

async function applyTagSet(op: Op, db: Database): Promise<void> {
  const payload = op.payload as { tags?: string[] };
  const fileId = requireFileId(db, op);
  const wanted = Array.isArray(payload.tags) ? payload.tags : [];
  const current = db
    .prepare("SELECT t.id, t.name FROM tags t JOIN file_tags ft ON ft.tag_id = t.id WHERE ft.file_id = ?")
    .all(fileId) as { id: number; name: string }[];
  const drop = current.filter((t) => !wanted.includes(t.name)).map((t) => t.id);
  if (drop.length > 0) removeTags(fileId, drop);
  const add = wanted.filter((n) => !current.some((t) => t.name === n));
  if (add.length > 0) addTags(fileId, add);
}

async function applyFavoriteSet(op: Op, db: Database): Promise<void> {
  const payload = op.payload as { favorite?: boolean };
  const fileId = requireFileId(db, op);
  if (typeof payload.favorite === "boolean") {
    setFavorite(fileId, payload.favorite);
  }
}

async function applyProjectRegister(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    name?: string;
    slug?: string;
    path?: string;
    description?: string | null;
    remote_url?: string | null;
  };
  if (!payload.name || !payload.slug || !payload.path) {
    throw new Error(
      `applyRemoteOp: project.register requires name, slug, and path for gid ${op.gid}`,
    );
  }

  const byGid = db
    .prepare("SELECT id FROM projects WHERE gid = ?")
    .get(op.gid) as { id: number } | undefined;

  if (byGid) {
    db.prepare(`
      UPDATE projects SET
        name = ?,
        slug = ?,
        path = COALESCE(?, path),
        description = COALESCE(?, description),
        remote_url = COALESCE(?, remote_url)
      WHERE id = ?
    `).run(
      payload.name,
      payload.slug,
      payload.path,
      payload.description ?? null,
      payload.remote_url ?? null,
      byGid.id,
    );
  } else {
    const byNameOrSlug = db
      .prepare("SELECT id FROM projects WHERE name = ? OR slug = ?")
      .get(payload.name, payload.slug) as { id: number } | undefined;

    if (byNameOrSlug) {
      db.prepare(`
        UPDATE projects SET
          gid = ?,
          description = COALESCE(?, description),
          remote_url = COALESCE(?, remote_url)
        WHERE id = ?
      `).run(
        op.gid,
        payload.description ?? null,
        payload.remote_url ?? null,
        byNameOrSlug.id,
      );
    } else {
      db.prepare(`
        INSERT INTO projects (name, slug, path, description, remote_url, gid)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        payload.name,
        payload.slug,
        payload.path,
        payload.description ?? null,
        payload.remote_url ?? null,
        op.gid,
      );
    }
  }
}

async function applyProjectUnregister(op: Op, db: Database): Promise<void> {
  const payload = op.payload as { slug?: string | null };
  const project = db
    .prepare("SELECT id FROM projects WHERE gid = ? OR (slug = ? AND ? IS NOT NULL)")
    .get(op.gid, payload.slug ?? null, payload.slug ?? null) as
    | { id: number }
    | undefined;

  if (project) {
    unregisterProject(project.id);
  }
}

// ---------------------------------------------------------------------------
// Calendar Op Handlers
// ---------------------------------------------------------------------------

async function applyCalendarEntityUpsert(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    name: string;
    kind?: string | null;
    notes?: string | null;
    timezone?: string | null;
    active?: boolean;
    deleted?: boolean;
  };

  const existing = db
    .prepare("SELECT id FROM calendar_entities WHERE gid = ?")
    .get(op.gid) as { id: number } | undefined;

  if (payload.deleted) {
    if (existing) {
      deleteEntity(existing.id);
    }
  } else {
    if (existing) {
      updateEntity(existing.id, {
        name: payload.name,
        kind: payload.kind ?? undefined,
        notes: payload.notes ?? undefined,
        timezone: payload.timezone ?? undefined,
        active: payload.active,
      });
    } else {
      const created = createEntity({
        name: payload.name,
        kind: payload.kind ?? undefined,
        notes: payload.notes ?? undefined,
        timezone: payload.timezone ?? undefined,
        active: payload.active,
      });
      db.prepare("UPDATE calendar_entities SET gid = ? WHERE id = ?").run(op.gid, created.id);
    }
  }
}

async function applyCalendarEventUpsert(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    entity_gid?: string;
    type: string;
    title: string;
    notes?: string | null;
    starts_at: string;
    ends_at: string;
    original_timezone?: string | null;
    source?: string | null;
    deleted?: boolean;
  };

  const existing = db
    .prepare("SELECT id FROM calendar_events WHERE gid = ?")
    .get(op.gid) as { id: number } | undefined;

  if (payload.deleted) {
    if (existing) {
      deleteEvent(existing.id);
    }
  } else {
    const entityId = requireEntityId(db, payload.entity_gid, "calendar.event.upsert");
    if (existing) {
      updateEvent(existing.id, {
        entity_id: entityId,
        type: payload.type,
        title: payload.title,
        notes: payload.notes,
        starts_at: payload.starts_at,
        ends_at: payload.ends_at,
        original_timezone: payload.original_timezone,
        source: payload.source,
      });
    } else {
      const created = createEvent({
        entity_id: entityId,
        type: payload.type,
        title: payload.title,
        notes: payload.notes,
        starts_at: payload.starts_at,
        ends_at: payload.ends_at,
        original_timezone: payload.original_timezone,
        source: payload.source,
      });
      db.prepare("UPDATE calendar_events SET gid = ? WHERE id = ?").run(op.gid, created.id);
    }
  }
}

async function applyCalendarLinkUpsert(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    from_entity_gid?: string;
    to_entity_gid?: string;
    label?: string | null;
    deleted?: boolean;
  };

  if (payload.deleted) {
    const link = db
      .prepare("SELECT from_entity_id, to_entity_id FROM calendar_links WHERE gid = ?")
      .get(op.gid) as { from_entity_id: number; to_entity_id: number } | undefined;
    if (link) unlinkEntities(link.from_entity_id, link.to_entity_id);
    return;
  }
  const fromId = requireEntityId(db, payload.from_entity_gid, "calendar.link.upsert");
  const toId = requireEntityId(db, payload.to_entity_gid, "calendar.link.upsert");
  linkEntities(fromId, toId, payload.label ?? undefined);
  db.prepare("UPDATE calendar_links SET gid = ? WHERE from_entity_id = ? AND to_entity_id = ?").run(op.gid, fromId, toId);
}

// ---------------------------------------------------------------------------
// Journal Op Handlers
// ---------------------------------------------------------------------------

async function applyJournalMetaUpsert(op: Op, db: Database): Promise<void> {
  const payload = op.payload as {
    project_gid?: string | null;
    task_slug: string;
    status_latest?: string | null;
    started_at?: string | null;
    last_active_at?: string | null;
    touched_files?: string[];
    raw_sources?: string[];
    git_refs?: Array<{ ref_type: "branch" | "commit" | "ticket"; ref_value: string }>;
  };

  const file = db
    .prepare("SELECT id, project_id FROM files WHERE gid = ?")
    .get(op.gid) as { id: number; project_id: number | null } | undefined;
  if (!file) throw new UnappliableOpError(`journal.meta.upsert for unknown file ${op.gid}`);
  const targetFileId = file.id;

  const fileExists = db.prepare("SELECT 1 FROM files WHERE id = ?").get(targetFileId);
  if (fileExists) {
    let projectId = localProjectId(db, payload.project_gid) ?? file.project_id ?? undefined;
    if (projectId !== undefined) {
      const proj = db.prepare("SELECT 1 FROM projects WHERE id = ?").get(projectId);
      if (!proj) projectId = undefined;
    }
    if (!projectId) {
      const anyProj = db.prepare("SELECT id FROM projects LIMIT 1").get() as
        | { id: number }
        | undefined;
      if (anyProj) {
        projectId = anyProj.id;
      } else {
        db.prepare(
          "INSERT OR IGNORE INTO projects (name, slug, path) VALUES ('Default Project', 'default', NULL)",
        ).run();
        const p = db.prepare("SELECT id FROM projects WHERE slug = 'default'").get() as {
          id: number;
        };
        projectId = p.id;
      }
    }

    const nowIso = new Date().toISOString();
    const startedAt = payload.started_at ?? nowIso;
    const lastActiveAt = payload.last_active_at ?? nowIso;

    upsertJournalMeta({
      file_id: targetFileId,
      project_id: projectId,
      task_slug: payload.task_slug,
      status_latest: (payload.status_latest as any) ?? null,
      started_at: startedAt,
      last_active_at: lastActiveAt,
      touched_files: payload.touched_files ?? [],
      raw_sources: payload.raw_sources ?? [],
      git_refs: (payload.git_refs as any) ?? [],
    });
    db.prepare("UPDATE journal_meta SET gid = ? WHERE file_id = ?").run(op.gid, targetFileId);
  }
}

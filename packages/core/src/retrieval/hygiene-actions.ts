import { getDatabase } from "../db/index.js";
import { readFile, updateFile, deleteFile } from "../files/index.js";
import { addTags, getTagsForFiles } from "../metadata/index.js";

export type HygieneIssueKind = "duplicate" | "overlap" | "stale";

export interface HygieneDismissal {
  kind: HygieneIssueKind;
  item_key: string;
  reason: string | null;
  created_at: string;
}

export interface ResolveDuplicateOptions {
  keepId: number;
  removeId: number;
  mode: "keep" | "merge";
  mergedContent?: string;
  copyTags?: boolean;
  dataDir: string;
}

export interface ResolveDuplicateResult {
  kept_id: number;
  removed_id: number;
  mode: "keep" | "merge";
  copied_tags: string[];
  updated: boolean;
}

export interface ReplaceStaleRefOptions {
  fileId: number;
  oldPath: string;
  newPath: string;
  dataDir: string;
  applyToAllFiles?: boolean;
  includeJournal?: boolean;
}

export interface ReplaceStaleRefResult {
  updated_files: Array<{ id: number; title: string; replacements: number }>;
  total_replacements: number;
}

export interface EditStaleRefLineOptions {
  fileId: number;
  line: number;
  action: "remove_line" | "replace_line";
  newLine?: string;
  dataDir: string;
}

export function hygieneDuplicateKey(idA: number, idB: number): string {
  return `${Math.min(idA, idB)}:${Math.max(idA, idB)}`;
}

export function hygieneOverlapKey(noteId: number, dictId: number): string {
  return `${noteId}:${dictId}`;
}

export function hygieneStaleKey(fileId: number, referencedPath: string): string {
  return `${fileId}:${referencedPath}`;
}

export function dismissHygieneItem(
  kind: HygieneIssueKind,
  itemKey: string,
  reason?: string | null
): void {
  const db = getDatabase();
  db.prepare(
    `INSERT OR REPLACE INTO hygiene_dismissals (kind, item_key, reason, created_at)
     VALUES (?, ?, ?, datetime('now'))`
  ).run(kind, itemKey, reason ?? null);
}

export function undismissHygieneItem(kind: HygieneIssueKind, itemKey: string): boolean {
  const db = getDatabase();
  const res = db
    .prepare("DELETE FROM hygiene_dismissals WHERE kind = ? AND item_key = ?")
    .run(kind, itemKey);
  return res.changes > 0;
}

export function listHygieneDismissals(kind?: HygieneIssueKind): HygieneDismissal[] {
  const db = getDatabase();
  if (kind) {
    return db
      .prepare(
        "SELECT kind, item_key, reason, created_at FROM hygiene_dismissals WHERE kind = ? ORDER BY created_at DESC"
      )
      .all(kind) as HygieneDismissal[];
  }
  return db
    .prepare(
      "SELECT kind, item_key, reason, created_at FROM hygiene_dismissals ORDER BY created_at DESC"
    )
    .all() as HygieneDismissal[];
}

export function getDismissedKeySet(kind?: HygieneIssueKind): Set<string> {
  try {
    const rows = listHygieneDismissals(kind);
    return new Set(rows.map((r) => `${r.kind}:${r.item_key}`));
  } catch {
    return new Set();
  }
}

/**
 * Resolves a near-duplicate or note-vs-dictionary pair by keeping or merging into `keepId`,
 * optionally copying unique tags from `removeId`, and deleting `removeId`.
 */
export async function resolveDuplicateFiles(
  opts: ResolveDuplicateOptions
): Promise<ResolveDuplicateResult> {
  if (opts.keepId === opts.removeId) {
    throw new Error("keepId and removeId must refer to different files");
  }

  const keepFile = readFile(opts.keepId);
  const removeFile = readFile(opts.removeId);

  if (keepFile.project_id !== null || removeFile.project_id !== null) {
    throw new Error(
      "Knowledge Hygiene only resolves Knowledge Base files (not project repository files)"
    );
  }

  let updated = false;
  if (opts.mode === "merge") {
    const nextContent =
      typeof opts.mergedContent === "string" && opts.mergedContent.trim().length > 0
        ? opts.mergedContent
        : `${keepFile.content.trimEnd()}\n\n---\n\n## Merged from ${removeFile.title}\n\n${removeFile.content.trim()}\n`;
    await updateFile(opts.keepId, nextContent, opts.dataDir);
    updated = true;
  }

  let copiedTags: string[] = [];
  if (opts.copyTags !== false) {
    const tagMap = getTagsForFiles([opts.keepId, opts.removeId]);
    const keepTags = new Set(tagMap.get(opts.keepId) ?? []);
    const missingTags = (tagMap.get(opts.removeId) ?? []).filter((t) => !keepTags.has(t));
    if (missingTags.length > 0) {
      addTags(opts.keepId, missingTags);
      copiedTags = missingTags;
    }
  }

  await deleteFile(opts.removeId, opts.dataDir);

  try {
    const db = getDatabase();
    const idStr = String(opts.removeId);
    db.prepare(
      `DELETE FROM hygiene_dismissals
       WHERE (kind = 'stale' AND item_key LIKE ?)
          OR (kind IN ('duplicate', 'overlap') AND (item_key LIKE ? OR item_key LIKE ?))`
    ).run(`${idStr}:%`, `${idStr}:%`, `%:${idStr}`);
  } catch {
    // Non-fatal cleanup
  }

  return {
    kept_id: opts.keepId,
    removed_id: opts.removeId,
    mode: opts.mode,
    copied_tags: copiedTags,
    updated,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rewriteTarget(raw: string, normalizedOld: string, normalizedNew: string): { next: string; changed: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { next: raw, changed: false };
  const hasDotSlash = trimmed.startsWith("./");
  const withoutDotSlash = hasDotSlash ? trimmed.slice(2) : trimmed;

  const matchRe = new RegExp(`^(${escapeRegExp(normalizedOld)})((?::\\d+(?::\\d+)?)?(?:[?#].*)?)$`);
  const m = matchRe.exec(withoutDotSlash);
  if (!m) return { next: raw, changed: false };

  const prefix = hasDotSlash && !normalizedNew.startsWith("./") ? "./" : "";
  const suffix = m[2] ?? "";
  return {
    next: raw.replace(trimmed, () => `${prefix}${normalizedNew}${suffix}`),
    changed: true,
  };
}

/**
 * Rewrites exact matches of `oldPath` (outside fenced code blocks) inside inline backticks
 * and markdown links while preserving optional `./`, `?query`, `#anchor`, and `:line(:col)` suffixes.
 */
export function replacePathInMarkdown(
  content: string,
  oldPath: string,
  newPath: string
): { content: string; replacements: number } {
  const normalizedOld = oldPath.trim().replace(/^\.\//, "");
  const normalizedNew = newPath.trim().replace(/^\.\//, "");
  if (!normalizedOld || !normalizedNew || normalizedOld === normalizedNew) {
    return { content, replacements: 0 };
  }

  const hasCrLf = content.includes("\r\n");
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let inFence = false;
  let replacements = 0;

  const rewrittenLines = lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    let updated = line.replace(/`([^`\n]+)`/g, (full, inner: string) => {
      const { next, changed } = rewriteTarget(inner, normalizedOld, normalizedNew);
      if (changed) {
        replacements++;
        return `\`${next}\``;
      }
      return full;
    });

    updated = updated.replace(/(\[[^\]]*\]\()([^)\s]+)(\))/g, (full, p1: string, target: string, p3: string) => {
      const { next, changed } = rewriteTarget(target, normalizedOld, normalizedNew);
      if (changed) {
        replacements++;
        return `${p1}${next}${p3}`;
      }
      return full;
    });

    return updated;
  });

  const joined = rewrittenLines.join(hasCrLf ? "\r\n" : "\n");
  return { content: joined, replacements };
}

/**
 * Replaces a stale repo-relative path reference inside one KB file or across all matching KB files.
 */
export async function replaceStaleReference(
  opts: ReplaceStaleRefOptions
): Promise<ReplaceStaleRefResult> {
  const oldPath = opts.oldPath.trim();
  const newPath = opts.newPath.trim();
  if (!oldPath || !newPath) {
    throw new Error("oldPath and newPath must be non-empty");
  }
  if (oldPath === newPath) {
    throw new Error("oldPath and newPath must differ");
  }

  const db = getDatabase();
  let targetIds: number[];
  if (opts.applyToAllFiles) {
    let sql = "SELECT id FROM files WHERE project_id IS NULL";
    if (!opts.includeJournal) {
      sql += ` AND NOT (
        COALESCE(content_class, '') = 'journal'
        OR path LIKE '%/knowledge/journal/%'
        OR path LIKE '%\\knowledge\\journal\\%'
        OR path LIKE 'knowledge/journal/%'
      )`;
    }
    targetIds = (db.prepare(sql).all() as Array<{ id: number }>).map((r) => r.id);
    if (!targetIds.includes(opts.fileId)) {
      targetIds.unshift(opts.fileId);
    }
  } else {
    targetIds = [opts.fileId];
  }

  const updatedFiles: Array<{ id: number; title: string; replacements: number }> = [];
  let totalReplacements = 0;

  for (const id of targetIds) {
    let file;
    try {
      file = readFile(id);
    } catch (e) {
      if (id === opts.fileId) throw e;
      continue;
    }
    const { content: nextContent, replacements } = replacePathInMarkdown(
      file.content,
      oldPath,
      newPath
    );
    if (replacements > 0) {
      await updateFile(id, nextContent, opts.dataDir);
      updatedFiles.push({ id, title: file.title, replacements });
      totalReplacements += replacements;
    }
  }

  return {
    updated_files: updatedFiles,
    total_replacements: totalReplacements,
  };
}

/**
 * Edits or removes a single 1-based line inside a file referenced by a stale-path finding.
 */
export async function editStaleReferenceLine(
  opts: EditStaleRefLineOptions
): Promise<void> {
  const file = readFile(opts.fileId);
  const hasCrLf = file.content.includes("\r\n");
  const lines = file.content.replace(/\r\n/g, "\n").split("\n");

  if (!Number.isInteger(opts.line) || opts.line < 1 || opts.line > lines.length) {
    throw new Error(`Line ${opts.line} out of bounds for file #${opts.fileId} (1-${lines.length})`);
  }

  if (opts.action === "remove_line") {
    lines.splice(opts.line - 1, 1);
  } else {
    lines[opts.line - 1] = opts.newLine ?? "";
  }

  await updateFile(opts.fileId, lines.join(hasCrLf ? "\r\n" : "\n"), opts.dataDir);
}

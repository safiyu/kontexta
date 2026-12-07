import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { getDatabase } from "../db/index.js";
import { readFile, updateFile } from "../files/index.js";
import { getTagsForFiles } from "../metadata/index.js";
import type { ContentClass, StorageType } from "../types.js";
import { getDataDir } from "../util/paths.js";
import { hashActionLine, parseMarkdownActions } from "./parser.js";
import type {
  ActionDismissalRecord,
  HarvestActionsFacets,
  HarvestActionsOptions,
  HarvestActionsResult,
  HarvestActionsSummary,
  HarvestedItem,
  HarvestedItemKind,
  OpenActionsCount,
  ParsedActionLine,
  ResolveActionInput,
  ResolveActionResult,
} from "./types.js";

export * from "./types.js";
export { hashActionLine, isLineMarkedResolved, parseMarkdownActions } from "./parser.js";

const ALLOWED_EXTENSIONS = new Set(["", ".md", ".markdown", ".txt"]);
const DEFAULT_STALE_DAYS = 14;
const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 2000;
const MAX_PARSED_ACTIONS_CACHE = 4096;

// Only KB `local` files are cached (keyed by file_id + SQLite content_hash,
// which updates atomically with files.content). Project `reference` files
// keep live disk reads + fresh parsing so external edits never drift or trip LINE_CONFLICT.
const parsedActionsCache = new Map<string, ParsedActionLine[]>();

export function clearParsedActionsCache(): void {
  parsedActionsCache.clear();
}

function getOrParseLocalActions(fileId: number, contentHash: string, content: string): ParsedActionLine[] {
  const key = `${fileId}:${contentHash}`;
  const cached = parsedActionsCache.get(key);
  if (cached !== undefined) {
    // Refresh insertion order for LRU eviction.
    parsedActionsCache.delete(key);
    parsedActionsCache.set(key, cached);
    return cached;
  }
  const parsed = parseMarkdownActions(content);
  if (parsedActionsCache.size >= MAX_PARSED_ACTIONS_CACHE) {
    const oldest = parsedActionsCache.keys().next().value;
    if (oldest !== undefined) parsedActionsCache.delete(oldest);
  }
  parsedActionsCache.set(key, parsed);
  return parsed;
}

export class ActionLineConflictError extends Error {
  readonly code = "LINE_CONFLICT";
  constructor(message: string) {
    super(message);
    this.name = "ActionLineConflictError";
  }
}

interface ActionFileRow {
  id: number;
  path: string;
  title: string;
  project_id: number | null;
  project_name: string | null;
  storage_type: StorageType;
  content_class: ContentClass | null;
  content_hash: string | null;
  content: string | null;
  updated_at: string;
}

function isEligiblePath(path: string): boolean {
  const ext = extname(path).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function computeAgeDays(updatedAt: string, nowMs: number): number {
  if (!updatedAt) return 0;
  // SQLite datetime strings use `YYYY-MM-DD HH:MM:SS` in UTC; normalize to ISO UTC if needed
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(updatedAt)
    ? `${updatedAt.replace(" ", "T")}Z`
    : updatedAt;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 86_400_000));
}

function loadFileText(row: ActionFileRow): string | null {
  if (row.storage_type === "local" && row.content !== undefined && row.content !== null) {
    return row.content;
  }
  try {
    if (!existsSync(row.path)) return null;
    return readFileSync(row.path, "utf8");
  } catch {
    return null;
  }
}

function loadDismissalMap(): Map<string, string | null> {
  const db = getDatabase();
  try {
    const rows = db
      .prepare("SELECT item_key, reason FROM action_dismissals")
      .all() as Array<{ item_key: string; reason: string | null }>;
    const map = new Map<string, string | null>();
    for (const row of rows) {
      map.set(row.item_key, row.reason ?? null);
    }
    return map;
  } catch {
    return new Map();
  }
}

function inferKindForLine(rawLine: string, fallbackKind: HarvestedItemKind): HarvestedItemKind {
  const lower = rawLine.toLowerCase();
  if (
    lower.includes("open question") ||
    lower.includes("question:") ||
    lower.includes("decision needed") ||
    lower.includes("tbd:")
  ) {
    return "question";
  }
  return fallbackKind;
}

function stripResolutionSuffix(line: string): string {
  return line
    .replace(/\s+(?:—|--|-)\s*Resolved\s*:.*$/i, "")
    .replace(/\s+\[(?:DONE|RESOLVED)\]\s*$/i, "")
    .replace(/\s+$/, "");
}

function transformResolvedLine(
  rawLine: string,
  action: ResolveActionInput["action"],
  answer?: string,
): string {
  const trimmedAnswer = typeof answer === "string" ? answer.trim() : "";
  if (action === "answer" && !trimmedAnswer) {
    throw new Error("Non-empty answer text is required when resolving with action='answer'");
  }

  const checkboxMatch = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)(.+)$/.exec(rawLine);
  if (checkboxMatch) {
    const [, prefix, , mid, rest] = checkboxMatch;
    const cleanRest = stripResolutionSuffix(rest);
    if (action === "reopen") {
      return `${prefix} ${mid}${cleanRest}`;
    }
    if (trimmedAnswer) {
      return `${prefix}x${mid}${cleanRest} — Resolved: ${trimmedAnswer}`;
    }
    return `${prefix}x${mid}${rest}`;
  }

  const cleanLine = stripResolutionSuffix(rawLine);
  if (action === "reopen") {
    return cleanLine;
  }
  if (trimmedAnswer) {
    return `${cleanLine} — Resolved: ${trimmedAnswer}`;
  }
  const kind = inferKindForLine(cleanLine, "action");
  return `${cleanLine} [${kind === "question" ? "RESOLVED" : "DONE"}]`;
}

function collectScopedItems(options: HarvestActionsOptions = {}): {
  items: HarvestedItem[];
  totalScannedFiles: number;
} {
  const db = getDatabase();
  const where: string[] = [];
  const params: unknown[] = [];

  if (options.project_id === null) {
    where.push("f.project_id IS NULL");
  } else if (typeof options.project_id === "number") {
    where.push("f.project_id = ?");
    params.push(options.project_id);
  }

  if (!options.include_journal) {
    where.push("(f.content_class IS NULL OR f.content_class != 'journal')");
    where.push("f.path NOT LIKE 'journal/%'");
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT f.id, f.path, f.title, f.project_id, p.name AS project_name,
              f.storage_type, f.content_class, f.content_hash, f.content, f.updated_at
       FROM files f
       LEFT JOIN projects p ON p.id = f.project_id
       ${whereClause}
       ORDER BY f.updated_at DESC, f.id ASC`,
    )
    .all(...params) as ActionFileRow[];

  const eligibleRows = rows.filter((row) => isEligiblePath(row.path));
  const tagMap = getTagsForFiles(eligibleRows.map((r) => r.id));
  const dismissals = loadDismissalMap();

  const nowMs = Date.now();
  const todayIsoDate = new Date(nowMs).toISOString().slice(0, 10);
  const staleDays =
    typeof options.stale_days === "number" && options.stale_days > 0
      ? options.stale_days
      : DEFAULT_STALE_DAYS;

  const items: HarvestedItem[] = [];
  for (const row of eligibleRows) {
    const content = loadFileText(row);
    if (!content) continue;

    const parsedLines =
      row.storage_type === "local" && row.content_hash
        ? getOrParseLocalActions(row.id, row.content_hash, content)
        : parseMarkdownActions(content);
    if (parsedLines.length === 0) continue;

    const fileTags = tagMap.get(row.id) ?? [];
    const ageDays = computeAgeDays(row.updated_at, nowMs);

    for (const parsed of parsedLines) {
      const itemKey = `${row.id}:${parsed.line_hash}:${parsed.occurrence}`;
      const isDismissed = dismissals.has(itemKey);
      const dismissedReason = isDismissed ? (dismissals.get(itemKey) ?? null) : null;
      const effectiveStatus = isDismissed ? "dismissed" : parsed.status;
      const isOverdue =
        effectiveStatus === "open" && parsed.due_date !== null && parsed.due_date < todayIsoDate;
      const isStale = effectiveStatus === "open" && ageDays >= staleDays;

      items.push({
        ...parsed,
        item_key: itemKey,
        file_id: row.id,
        file_title: row.title,
        file_path: row.path,
        project_id: row.project_id ?? null,
        project_name: row.project_name ?? null,
        content_class: row.content_class ?? null,
        tags: fileTags,
        status: effectiveStatus,
        is_overdue: isOverdue,
        is_stale: isStale,
        age_days: ageDays,
        dismissed: isDismissed,
        dismissed_reason: dismissedReason,
        file_updated_at: row.updated_at,
      });
    }
  }

  return { items, totalScannedFiles: eligibleRows.length };
}

function buildSummaryAndFacets(
  allScopedItems: HarvestedItem[],
  totalScannedFiles: number,
): { summary: HarvestActionsSummary; facets: HarvestActionsFacets } {
  const summary: HarvestActionsSummary = {
    total_scanned_files: totalScannedFiles,
    open_total: 0,
    open_actions: 0,
    open_questions: 0,
    done_total: 0,
    dismissed_total: 0,
    overdue_total: 0,
    stale_total: 0,
    attention_total: 0,
  };

  const ownerCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const projectCounts = new Map<string, { id: number | null; name: string; count: number }>();

  for (const item of allScopedItems) {
    if (item.status === "open") {
      summary.open_total++;
      if (item.kind === "action") summary.open_actions++;
      else summary.open_questions++;
      if (item.is_overdue) summary.overdue_total++;
      if (item.is_stale) summary.stale_total++;
      if (item.is_overdue || item.is_stale) summary.attention_total++;

      for (const owner of item.owners) {
        ownerCounts.set(owner, (ownerCounts.get(owner) ?? 0) + 1);
      }
      for (const tag of item.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
      const pKey = item.project_id === null ? "kb" : String(item.project_id);
      const existing = projectCounts.get(pKey);
      if (existing) {
        existing.count++;
      } else {
        projectCounts.set(pKey, {
          id: item.project_id,
          name: item.project_name ?? "Knowledge Base",
          count: 1,
        });
      }
    } else if (item.status === "done") {
      summary.done_total++;
    } else if (item.status === "dismissed") {
      summary.dismissed_total++;
    }
  }

  const facets: HarvestActionsFacets = {
    owners: Array.from(ownerCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    tags: Array.from(tagCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    projects: Array.from(projectCounts.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    ),
  };

  return { summary, facets };
}

function compareItems(a: HarvestedItem, b: HarvestedItem): number {
  const statusRank = (s: HarvestedItem["status"]) => (s === "open" ? 0 : s === "done" ? 1 : 2);
  const sDiff = statusRank(a.status) - statusRank(b.status);
  if (sDiff !== 0) return sDiff;

  if (a.is_overdue !== b.is_overdue) return a.is_overdue ? -1 : 1;

  if (a.due_date && b.due_date) {
    const dDiff = a.due_date.localeCompare(b.due_date);
    if (dDiff !== 0) return dDiff;
  } else if (a.due_date || b.due_date) {
    return a.due_date ? -1 : 1;
  }

  const uDiff = (b.file_updated_at || "").localeCompare(a.file_updated_at || "");
  if (uDiff !== 0) return uDiff;

  if (a.file_id !== b.file_id) return a.file_id - b.file_id;
  return a.line - b.line;
}

/**
 * Scan indexed Markdown/text files across the scoped vault and return harvested
 * action items and open questions with summary stats, facets, and source provenance.
 */
export function harvestActions(options: HarvestActionsOptions = {}): HarvestActionsResult {
  const { items: scopedItems, totalScannedFiles } = collectScopedItems(options);
  const { summary, facets } = buildSummaryAndFacets(scopedItems, totalScannedFiles);

  const allowedStatuses = new Set<HarvestedItem["status"]>();
  if (options.status === "all") {
    allowedStatuses.add("open");
    allowedStatuses.add("done");
    allowedStatuses.add("dismissed");
  } else if (options.status) {
    allowedStatuses.add(options.status);
  } else {
    allowedStatuses.add("open");
    if (options.include_done) allowedStatuses.add("done");
    if (options.include_dismissed) allowedStatuses.add("dismissed");
  }

  const ownerFilter = options.owner?.trim().replace(/^@/, "").toLowerCase();
  const tagFilter = options.tag?.trim().toLowerCase();
  const queryFilter = options.query?.trim().toLowerCase();

  let filtered = scopedItems.filter((item) => {
    if (!allowedStatuses.has(item.status)) return false;
    if (options.kind && item.kind !== options.kind) return false;
    if (ownerFilter && !item.owners.includes(ownerFilter)) return false;
    if (tagFilter && !item.tags.some((t) => t.toLowerCase() === tagFilter)) return false;
    if (queryFilter) {
      const haystack = [
        item.text,
        item.file_title,
        item.file_path,
        item.section ?? "",
        item.project_name ?? "",
        ...item.owners.map((o) => `@${o}`),
        ...item.tags,
      ]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(queryFilter)) return false;
    }
    return true;
  });

  filtered = filtered.sort(compareItems);
  const limit =
    typeof options.limit === "number" && options.limit > 0
      ? Math.min(options.limit, MAX_LIMIT)
      : DEFAULT_LIMIT;

  return {
    items: filtered.slice(0, limit),
    summary,
    facets,
  };
}

/**
 * Lightweight count helper for UI badges (AppRail) without returning full item lists.
 */
export function getOpenActionsCount(options: { include_journal?: boolean } = {}): OpenActionsCount {
  const result = harvestActions({
    include_journal: options.include_journal ?? false,
    status: "open",
    limit: 1,
  });
  return {
    open_total: result.summary.open_total,
    open_actions: result.summary.open_actions,
    open_questions: result.summary.open_questions,
  };
}

/**
 * Complete, reopen, or answer an action item / open question directly inside its
 * source file via `updateFile`, guarded by a line-content hash check.
 */
export async function resolveHarvestedAction(
  input: ResolveActionInput,
): Promise<ResolveActionResult> {
  if (!Number.isInteger(input.file_id) || input.file_id <= 0) {
    throw new Error(`Invalid file_id: ${input.file_id}`);
  }
  if (!Number.isInteger(input.line) || input.line <= 0) {
    throw new Error(`Invalid 1-based line number: ${input.line}`);
  }

  const record = readFile(input.file_id);
  const eol = record.content.includes("\r\n") ? "\r\n" : "\n";
  const lines = record.content.split(/\r?\n/);

  let targetIdx = input.line - 1;
  if (input.line_hash) {
    const lineAtIdx = lines[targetIdx];
    const matchesTarget = lineAtIdx !== undefined && hashActionLine(lineAtIdx) === input.line_hash;
    if (!matchesTarget) {
      const matchingIndices: number[] = [];
      for (let i = 0; i < lines.length; i++) {
        if (hashActionLine(lines[i]) === input.line_hash) {
          matchingIndices.push(i);
        }
      }
      if (matchingIndices.length === 1) {
        targetIdx = matchingIndices[0];
      } else {
        throw new ActionLineConflictError(
          `Source line changed since harvest (file ${input.file_id}, line ${input.line}); refresh actions and retry.`,
        );
      }
    }
  } else if (targetIdx < 0 || targetIdx >= lines.length) {
    throw new ActionLineConflictError(
      `Line ${input.line} is out of bounds for file ${input.file_id} (${lines.length} lines).`,
    );
  }

  const previousLine = lines[targetIdx];
  const newLine = transformResolvedLine(previousLine, input.action, input.answer);
  const updated = newLine !== previousLine;

  if (updated) {
    lines[targetIdx] = newLine;
    await updateFile(input.file_id, lines.join(eol), input.dataDir ?? getDataDir());
  }

  return {
    updated,
    file_id: input.file_id,
    line: targetIdx + 1,
    previous_line: previousLine,
    new_line: newLine,
    new_line_hash: hashActionLine(newLine),
  };
}

/**
 * Dismiss a harvested item so it stays hidden from the default open queue.
 */
export function dismissHarvestedAction(itemKey: string, reason?: string): ActionDismissalRecord {
  const key = itemKey.trim();
  if (!key) throw new Error("item_key is required");

  const db = getDatabase();
  const cleanReason = typeof reason === "string" && reason.trim() ? reason.trim() : null;
  db.prepare(
    `INSERT OR REPLACE INTO action_dismissals (item_key, reason, created_at)
     VALUES (?, ?, datetime('now'))`,
  ).run(key, cleanReason);

  const row = db
    .prepare("SELECT item_key, reason, created_at FROM action_dismissals WHERE item_key = ?")
    .get(key) as ActionDismissalRecord;
  return row;
}

/**
 * Restore a previously dismissed harvested item back into active status.
 */
export function undismissHarvestedAction(itemKey: string): boolean {
  const key = itemKey.trim();
  if (!key) return false;
  const db = getDatabase();
  const info = db.prepare("DELETE FROM action_dismissals WHERE item_key = ?").run(key);
  return info.changes > 0;
}

/**
 * List all dismissed action/question records ordered most-recent first.
 */
export function listActionDismissals(): ActionDismissalRecord[] {
  const db = getDatabase();
  return db
    .prepare("SELECT item_key, reason, created_at FROM action_dismissals ORDER BY created_at DESC")
    .all() as ActionDismissalRecord[];
}

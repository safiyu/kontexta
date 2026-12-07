import { NextRequest, NextResponse } from "next/server";
import { statSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getDataDir, getDbPath, getDatabase, profileRelPath, getEmptySections,
  listEvents, findConflicts, getEntity, getOpenActionsCount,
  type CalendarEvent, type Conflict, type OpenActionsCount,
} from "kxta-core";
import { checkAuth } from "@/lib/auth";
import { ensureDbInitialized } from "@/lib/db-init";
import { actionsCache, getActionsFingerprint, getFilesFingerprint, welcomeStatsCache } from "@/lib/route-cache";

export interface WelcomeVaultStats {
  total_files: number;
  kb_files: number;
  project_files: number;
  project_count: number;
  tag_count: number;
  total_content_bytes: number;
  est_tokens: number;
  db_size_bytes: number;
  open_actions: number;
  open_questions: number;
  open_total: number;
}

export interface UpcomingEvent {
  id: number;
  title: string;
  starts_at: string;
  ends_at: string;
  entity_id: number;
  entity_name: string;
}

export interface WelcomeResponse {
  today: string;
  profile: {
    exists: boolean;
    name: string | null;
    emptySections: string[];
    daysSinceUpdate: number | null;
  };
  upcoming: UpcomingEvent[];
  conflicts: Array<{
    kind: Conflict["kind"];
    reason: string;
    event_a: { id: number; title: string; starts_at: string; entity_name: string };
    event_b: { id: number; title: string; starts_at: string; entity_name: string };
  }>;
  stats: WelcomeVaultStats;
}

// Extract the body under a required `## Name` heading; returns first non-empty line only.
function extractName(content: string): string | null {
  const start = content.match(/^##\s+Name\s*$/m);
  if (!start || start.index === undefined) return null;
  const rest = content.slice(start.index + start[0].length);
  const nextHeading = rest.match(/^##\s+/m);
  const section = nextHeading && nextHeading.index !== undefined ? rest.slice(0, nextHeading.index) : rest;
  for (const line of section.split("\n")) {
    const t = line.trim();
    if (t) return t.replace(/^[-*]\s+/, "");
  }
  return null;
}

const WINDOW_DAYS = 7;
const MAX_EVENTS = 5;
const MAX_CONFLICTS = 5;

function safeFileSize(path: string): number {
  try {
    return existsSync(path) ? statSync(path).size : 0;
  } catch {
    return 0;
  }
}

interface CachedVaultAgg {
  total_files: number;
  kb_files: number;
  project_files: number;
  project_count: number;
  tag_count: number;
  total_content_bytes: number;
  est_tokens: number;
}

function collectVaultStats(): WelcomeVaultStats {
  const stats: WelcomeVaultStats = {
    total_files: 0,
    kb_files: 0,
    project_files: 0,
    project_count: 0,
    tag_count: 0,
    total_content_bytes: 0,
    est_tokens: 0,
    db_size_bytes: 0,
    open_actions: 0,
    open_questions: 0,
    open_total: 0,
  };

  try {
    const db = getDatabase();
    const fp = getFilesFingerprint(db);
    let agg = welcomeStatsCache.get(fp) as CachedVaultAgg | undefined;
    if (!agg) {
      const fileAgg = db
        .prepare(
          `SELECT
             COUNT(*) AS total_files,
             COALESCE(SUM(CASE WHEN f.project_id IS NULL THEN 1 ELSE 0 END), 0) AS kb_files,
             COALESCE(SUM(CASE WHEN f.project_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS project_files,
             COALESCE(SUM(LENGTH(CAST(COALESCE(f.content, fts.content) AS BLOB))), 0) AS total_bytes,
             COALESCE(SUM(LENGTH(COALESCE(f.content, fts.content))), 0) AS total_chars
           FROM files f
           LEFT JOIN fts_index fts ON fts.rowid = f.id`,
        )
        .get() as {
          total_files: number;
          kb_files: number;
          project_files: number;
          total_bytes: number;
          total_chars: number;
        };

      let totalBytes = Number(fileAgg?.total_bytes ?? 0);
      let totalChars = Number(fileAgg?.total_chars ?? 0);

      // Fallback for any indexed reference files missing both inline content and FTS body
      const missingBodyRows = db
        .prepare(
          `SELECT f.path FROM files f
           LEFT JOIN fts_index fts ON fts.rowid = f.id
           WHERE f.content IS NULL AND fts.content IS NULL`,
        )
        .all() as Array<{ path: string }>;
      for (const row of missingBodyRows) {
        const sz = safeFileSize(row.path);
        totalBytes += sz;
        totalChars += sz;
      }

      let estTokens = 0;
      if (totalBytes > 0) {
        const mostlyAscii = totalChars > totalBytes * 0.7;
        estTokens = Math.max(1, Math.ceil(totalBytes / (mostlyAscii ? 4 : 3)));
      }

      const projRow = db.prepare("SELECT COUNT(*) AS n FROM projects").get() as { n: number };
      const tagRow = db.prepare("SELECT COUNT(*) AS n FROM tags").get() as { n: number };

      agg = {
        total_files: Number(fileAgg?.total_files ?? 0),
        kb_files: Number(fileAgg?.kb_files ?? 0),
        project_files: Number(fileAgg?.project_files ?? 0),
        project_count: Number(projRow?.n ?? 0),
        tag_count: Number(tagRow?.n ?? 0),
        total_content_bytes: totalBytes,
        est_tokens: estTokens,
      };
      welcomeStatsCache.set(fp, agg);
    }

    Object.assign(stats, agg);

    const dbPath = getDbPath();
    stats.db_size_bytes =
      safeFileSize(dbPath) + safeFileSize(`${dbPath}-wal`) + safeFileSize(`${dbPath}-shm`);

    const countCacheKey = `count|0|${getActionsFingerprint(db)}`;
    let actions = actionsCache.get(countCacheKey) as OpenActionsCount | undefined;
    if (!actions) {
      actions = getOpenActionsCount({ include_journal: false });
      actionsCache.set(countCacheKey, actions);
    }
    stats.open_actions = actions.open_actions;
    stats.open_questions = actions.open_questions;
    stats.open_total = actions.open_total;
  } catch {
    // Graceful fallback if DB is not yet initialized
  }

  return stats;
}

export async function GET(request: NextRequest) {
  if (!checkAuth(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    ensureDbInitialized();
  } catch {
    // Allow graceful degraded response if DB init fails in isolated tests
  }

  const now = new Date();
  const from = now.toISOString();
  const to = new Date(now.getTime() + WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const dataDir = getDataDir();
  const profilePath = join(dataDir, profileRelPath());
  const profileExists = existsSync(profilePath);
  let emptySections: string[] = [];
  let daysSinceUpdate: number | null = null;
  let name: string | null = null;
  if (profileExists) {
    try {
      const content = readFileSync(profilePath, "utf8");
      emptySections = getEmptySections(content);
      name = extractName(content);
    } catch {}
    try {
      const mtime = statSync(profilePath).mtime;
      daysSinceUpdate = Math.floor((Date.now() - mtime.getTime()) / (24 * 60 * 60 * 1000));
    } catch {}
  }

  let events: CalendarEvent[] = [];
  let conflicts: Conflict[] = [];
  try {
    events = listEvents({ from, to, limit: MAX_EVENTS });
    conflicts = findConflicts({ from, to }).conflicts.slice(0, MAX_CONFLICTS);
  } catch {}

  const entityNames = new Map<number, string>();
  const entityName = (id: number): string => {
    const cached = entityNames.get(id);
    if (cached !== undefined) return cached;
    const resolved = getEntity(id)?.name ?? `#${id}`;
    entityNames.set(id, resolved);
    return resolved;
  };

  const stats = collectVaultStats();

  const body: WelcomeResponse = {
    today: now.toISOString().slice(0, 10),
    profile: { exists: profileExists, name, emptySections, daysSinceUpdate },
    upcoming: events.map((e) => ({
      id: e.id,
      title: e.title,
      starts_at: e.starts_at,
      ends_at: e.ends_at,
      entity_id: e.entity_id,
      entity_name: entityName(e.entity_id),
    })),
    conflicts: conflicts.map((c) => ({
      kind: c.kind,
      reason: c.reason,
      event_a: { id: c.event_a.id, title: c.event_a.title, starts_at: c.event_a.starts_at, entity_name: entityName(c.event_a.entity_id) },
      event_b: { id: c.event_b.id, title: c.event_b.title, starts_at: c.event_b.starts_at, entity_name: entityName(c.event_b.entity_id) },
    })),
    stats,
  };

  return NextResponse.json(body);
}

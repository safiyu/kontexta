import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { getDatabase, getTagsForFiles, type FileRecord } from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { isJournalFile } from "@/lib/kb-layout";

const GENERIC_BACKLINK_TERMS = new Set([
  "readme",
  "readme.make",
  "index",
  "changelog",
  "license",
  "contributing",
  "todo",
  "notes",
  "summary",
  "overview",
  "guide",
  "docs",
  "config",
  "progress",
  "package",
  "makefile",
  "agents",
  "claude",
  "gemini",
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholeTerm(haystackLower: string, needleLower: string): boolean {
  if (!haystackLower || !needleLower) return false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(needleLower)}(?![\\p{L}\\p{N}])`, "u");
  return re.test(haystackLower);
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = req.nextUrl;
  const includeJournal =
    searchParams.get("include_journal") === "1" || searchParams.get("include_journal") === "true";
  const projectParam = searchParams.get("project_id");

  const db = getDatabase();
  let sql =
    "SELECT id, title, path, project_id, storage_type, content_class, updated_at FROM files WHERE 1=1";
  const params: any[] = [];

  if (projectParam === "kb") {
    sql += " AND project_id IS NULL";
  } else if (projectParam !== null && /^\d+$/.test(projectParam)) {
    sql += " AND project_id = ?";
    params.push(Number(projectParam));
  }

  // Exclude git worktree mirrors even if previously indexed in DB
  sql += ` AND path NOT LIKE '%/.worktrees/%'
    AND path NOT LIKE '%\\.worktrees\\%'
    AND path NOT LIKE '%/worktrees/%'
    AND path NOT LIKE '%\\worktrees\\%'`;

  if (!includeJournal) {
    sql += ` AND NOT (
      COALESCE(content_class, '') = 'journal'
      OR (
        project_id IS NULL
        AND (
          path LIKE '%/knowledge/journal/%'
          OR path LIKE '%\\knowledge\\journal\\%'
          OR path LIKE 'knowledge/journal/%'
        )
      )
    )`;
  }

  sql += " ORDER BY (project_id IS NULL) DESC, updated_at DESC, id DESC LIMIT 150";

  const rows = db.prepare(sql).all(...params) as Array<
    Pick<FileRecord, "id" | "title" | "path" | "project_id" | "storage_type" | "content_class" | "updated_at">
  >;

  const filtered = includeJournal ? rows : rows.filter((r) => !isJournalFile(r));
  const tagsMap = getTagsForFiles(filtered.map((r) => r.id));

  const allTags = new Set<string>();
  const nodes = filtered.map((r) => {
    const tags = tagsMap.get(r.id) ?? [];
    for (const t of tags) allTags.add(t);
    return {
      id: r.id,
      title: r.title,
      path: r.path,
      project_id: r.project_id,
      storage_type: r.storage_type,
      content_class: r.content_class,
      tags,
      updated_at: r.updated_at,
    };
  });

  type Edge = {
    source: number;
    target: number;
    kind: "link" | "tag";
    weight: number;
    sharedTags?: string[];
  };
  const edges: Edge[] = [];
  const linkSeen = new Set<string>();

  // 1. Batch-fetch indexed content once instead of running N*2 FTS queries.
  const contentById = new Map<number, string>();
  if (nodes.length > 0) {
    const placeholders = nodes.map(() => "?").join(",");
    const ftsRows = db
      .prepare(`SELECT rowid AS id, content FROM fts_index WHERE rowid IN (${placeholders})`)
      .all(...nodes.map((n) => n.id)) as Array<{ id: number; content: string | null }>;
    for (const r of ftsRows) {
      if (r.content) contentById.set(r.id, r.content.toLowerCase());
    }
  }

  const sourceOutCounts = new Map<number, number>();
  for (const target of nodes) {
    const titleTerm = target.title.trim().toLowerCase();
    const base = target.path.split(/[\\/]/).pop() ?? "";
    const stemTerm = base.replace(/\.[^./]+$/, "").trim().toLowerCase();
    const probes: string[] = [];
    if (titleTerm.length >= 4 && !GENERIC_BACKLINK_TERMS.has(titleTerm)) {
      probes.push(titleTerm);
    }
    if (
      stemTerm.length >= 4 &&
      stemTerm !== titleTerm &&
      !GENERIC_BACKLINK_TERMS.has(stemTerm)
    ) {
      probes.push(stemTerm);
    }
    if (probes.length === 0) continue;

    let count = 0;
    for (const candidate of nodes) {
      if (candidate.id === target.id || candidate.project_id !== target.project_id) continue;
      if ((sourceOutCounts.get(candidate.id) ?? 0) >= 6) continue;
      const body = contentById.get(candidate.id);
      if (!body) continue;
      if (!probes.some((p) => containsWholeTerm(body, p))) continue;

      const a = Math.min(candidate.id, target.id);
      const b = Math.max(candidate.id, target.id);
      const key = `${a}-${b}`;
      if (!linkSeen.has(key)) {
        linkSeen.add(key);
        edges.push({ source: candidate.id, target: target.id, kind: "link", weight: 2 });
        sourceOutCounts.set(candidate.id, (sourceOutCounts.get(candidate.id) ?? 0) + 1);
      }
      if (++count >= 6) break;
    }
  }

  // 2. Shared-tag edges (cap to top 3 strongest neighbors per node to prevent hairballs)
  const tagEdgesSeen = new Set<string>();
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    if (a.tags.length === 0) continue;
    const aTagSet = new Set(a.tags);
    const candidates: Array<{ target: number; shared: string[] }> = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const b = nodes[j];
      if (b.tags.length === 0) continue;
      const shared = b.tags.filter((t) => aTagSet.has(t));
      if (shared.length > 0) {
        candidates.push({ target: b.id, shared });
      }
    }
    candidates.sort((x, y) => y.shared.length - x.shared.length || x.target - y.target);
    for (const cand of candidates.slice(0, 3)) {
      const minId = Math.min(a.id, cand.target);
      const maxId = Math.max(a.id, cand.target);
      const key = `${minId}-${maxId}`;
      if (tagEdgesSeen.has(key)) continue;
      tagEdgesSeen.add(key);
      edges.push({
        source: a.id,
        target: cand.target,
        kind: "tag",
        weight: cand.shared.length,
        sharedTags: cand.shared,
      });
    }
  }

  const projects = db
    .prepare("SELECT id, name FROM projects ORDER BY name ASC")
    .all() as Array<{ id: number; name: string }>;

  return NextResponse.json({
    nodes,
    edges,
    tags: Array.from(allTags).sort(),
    projects,
  });
}

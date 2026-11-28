import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { search, hybridSearch, hasAnyEmbeddings, FtsQueryError, getDatabase, parseGid, type ContentClass, type FileRecord } from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { isJournalFile } from "@/lib/kb-layout";

type ParsedQuery =
  | { kind: "id"; id: number; fallbackToText: boolean }
  | { kind: "gid"; gid: string }
  | { kind: "invalid_id" }
  | { kind: "text" };

const CONTENT_CLASSES = new Set<ContentClass>(["dictionary", "note", "journal", "project"]);

/**
 * Recognizes file ID queries in the search bar:
 * - explicit numeric ID: `#42`, `id:42`, `id: 42`, `id:#42`, `file:42`, `file_id:42`
 * - explicit or bare GID: `gid:104@4f9e1a8b3c7d2e0f`, `104@4f9e1a8b3c7d2e0f`
 * - bare positive integer: `42` (returns exact ID match first plus FTS text hits)
 */
function parseFileIdQuery(raw: string): ParsedQuery {
  const trimmed = raw.trim();

  // Explicit numeric ID syntax: #42, id:42, id: 42, id:#42, file:42, file_id:42
  const explicitNum = /^(?:#|(?:(?:file_)?id|file):\s*#?)(\d+)$/i.exec(trimmed);
  if (explicitNum) {
    const n = Number(explicitNum[1]);
    return Number.isSafeInteger(n) && n > 0
      ? { kind: "id", id: n, fallbackToText: false }
      : { kind: "invalid_id" };
  }

  // Explicit GID prefix: gid:104@4f9e1a8b3c7d2e0f
  const explicitGid = /^gid:\s*(.+)$/i.exec(trimmed);
  if (explicitGid) {
    const candidate = explicitGid[1].trim();
    const parts = parseGid(candidate);
    return parts && Number.isSafeInteger(parts.localId) && parts.localId > 0
      ? { kind: "gid", gid: candidate }
      : { kind: "invalid_id" };
  }

  // Bare GID: 104@4f9e1a8b3c7d2e0f
  const gidParts = parseGid(trimmed);
  if (gidParts && Number.isSafeInteger(gidParts.localId) && gidParts.localId > 0) {
    return { kind: "gid", gid: trimmed };
  }

  // Bare positive integer: 42 (exact ID match ranked first + FTS text matches underneath)
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isSafeInteger(n) && n > 0) {
      return { kind: "id", id: n, fallbackToText: true };
    }
  }

  return { kind: "text" };
}

interface ParsedSearchFilters {
  textQuery: string;
  tags: string[];
  content_class?: ContentClass;
  favorite?: boolean;
  forceIncludeJournal: boolean;
  invalidFilter: boolean;
}

function parseSearchFilters(raw: string): ParsedSearchFilters {
  const tags: string[] = [];
  let content_class: ContentClass | undefined;
  let favorite: boolean | undefined;
  let forceIncludeJournal = false;
  let invalidFilter = false;
  const remaining: string[] = [];

  // Tokenize keeping quoted phrases and quoted filter values (e.g. `tag:"my tag"`)
  // intact while preserving stray unmatched quotes so FTS5 reports syntax errors.
  const tokens =
    raw.match(/(?:tag|kind|class):(?:"[^"]*"|'[^']*'|\S+)|"[^"]*"|'[^']*'|\S+/gi) ?? [];
  for (const tok of tokens) {
    if (
      (tok.startsWith('"') && tok.endsWith('"') && tok.length >= 2) ||
      (tok.startsWith("'") && tok.endsWith("'") && tok.length >= 2)
    ) {
      remaining.push(tok);
      continue;
    }

    const tagMatch = /^tag:(.*)$/i.exec(tok);
    if (tagMatch) {
      const val = tagMatch[1].replace(/^["']|["']$/g, "").trim();
      if (val) tags.push(val);
      else invalidFilter = true;
      continue;
    }

    const classMatch = /^(?:kind|class):(.*)$/i.exec(tok);
    if (classMatch) {
      const val = classMatch[1].replace(/^["']|["']$/g, "").trim().toLowerCase() as ContentClass;
      if (CONTENT_CLASSES.has(val)) {
        content_class = val;
        if (val === "journal") forceIncludeJournal = true;
      } else {
        invalidFilter = true;
      }
      continue;
    }

    if (/^(?:is:fav(?:orite)?|fav:true)$/i.test(tok)) {
      favorite = true;
      continue;
    }

    if (/^in:journal$/i.test(tok)) {
      content_class = "journal";
      forceIncludeJournal = true;
      continue;
    }

    remaining.push(tok);
  }

  return {
    textQuery: remaining.join(" ").trim(),
    tags,
    content_class,
    favorite,
    forceIncludeJournal,
    invalidFilter,
  };
}

function toIdMatch(row: FileRecord) {
  return {
    ...row,
    rank: 0,
    match_excerpt: null,
    title_highlight: null,
  };
}

function filterTextResults<T extends FileRecord>(rows: T[], includeJournal: boolean): T[] {
  return includeJournal ? rows : rows.filter((r) => !isJournalFile(r));
}

function queryFilteredFiles(filters: ParsedSearchFilters, includeJournal: boolean) {
  const db = getDatabase();
  let sql = "SELECT * FROM files WHERE 1=1";
  const params: any[] = [];

  if (!includeJournal) {
    sql +=
      " AND (files.content_class IS NULL OR files.content_class != 'journal')" +
      " AND lower(replace(files.path, '\\', '/')) NOT LIKE '%/knowledge/journal/%'";
  }

  if (filters.favorite) {
    sql += " AND EXISTS (SELECT 1 FROM favorites WHERE favorites.file_id = files.id)";
  }

  for (const tag of filters.tags) {
    sql += ` AND EXISTS (
      SELECT 1 FROM file_tags
      JOIN tags ON tags.id = file_tags.tag_id
      WHERE file_tags.file_id = files.id AND tags.name = ?
    )`;
    params.push(tag);
  }

  if (filters.content_class !== undefined) {
    sql += " AND files.content_class = ?";
    params.push(filters.content_class);
  }

  sql += " ORDER BY updated_at DESC, id DESC LIMIT 50";
  const rows = db.prepare(sql).all(...params) as FileRecord[];
  return rows.map(toIdMatch);
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = req.nextUrl;
  const q = searchParams.get("q");
  const trimmed = q?.trim() ?? "";
  const includeJournal =
    searchParams.get("include_journal") === "1" || searchParams.get("include_journal") === "true";

  if (!trimmed) {
    return NextResponse.json([]);
  }

  const parsed = parseFileIdQuery(trimmed);

  if (parsed.kind === "invalid_id") {
    return NextResponse.json([]);
  }

  if (parsed.kind === "gid") {
    const row = getDatabase()
      .prepare("SELECT * FROM files WHERE gid = ?")
      .get(parsed.gid) as FileRecord | undefined;
    return NextResponse.json(row ? [toIdMatch(row)] : []);
  }

  if (parsed.kind === "id") {
    const row = getDatabase()
      .prepare("SELECT * FROM files WHERE id = ?")
      .get(parsed.id) as FileRecord | undefined;

    if (!parsed.fallbackToText) {
      return NextResponse.json(row ? [toIdMatch(row)] : []);
    }

    let ftsResults: ReturnType<typeof search> = [];
    try {
      ftsResults = filterTextResults(search({ query: trimmed }), includeJournal);
    } catch (e: any) {
      if (!(e instanceof FtsQueryError)) {
        throw e;
      }
    }

    if (!row) {
      return NextResponse.json(ftsResults);
    }

    const merged = [toIdMatch(row), ...ftsResults.filter((r) => r.id !== parsed.id)];
    return NextResponse.json(merged);
  }

  const parsedFilters = parseSearchFilters(trimmed);
  if (parsedFilters.invalidFilter) {
    return NextResponse.json([]);
  }
  const effectiveIncludeJournal = includeJournal || parsedFilters.forceIncludeJournal;
  const hasFilters =
    parsedFilters.tags.length > 0 ||
    parsedFilters.content_class !== undefined ||
    parsedFilters.favorite === true;

  if (!parsedFilters.textQuery && hasFilters) {
    const rows = queryFilteredFiles(parsedFilters, effectiveIncludeJournal);
    return NextResponse.json(filterTextResults(rows, effectiveIncludeJournal));
  }

  if (!parsedFilters.textQuery) {
    return NextResponse.json([]);
  }

  const searchMode = searchParams.get("mode");
  const useHybrid = searchMode === "hybrid" || (searchMode !== "fts" && hasAnyEmbeddings());

  try {
    if (useHybrid) {
      const hRes = await hybridSearch({
        query: parsedFilters.textQuery,
        ...(parsedFilters.tags.length > 0 ? { tags: parsedFilters.tags } : {}),
        ...(parsedFilters.content_class !== undefined ? { content_class: parsedFilters.content_class } : {}),
        ...(parsedFilters.favorite ? { favorite: true } : {}),
        exclude_journal: !effectiveIncludeJournal,
        skip_backfill: searchMode !== "hybrid",
      });
      const sanitizedMatches = hRes.matches.map((m) =>
        m.best_chunk
          ? {
              ...m,
              best_chunk: {
                chunk_id: m.best_chunk.chunk_id,
                chunk_index: m.best_chunk.chunk_index,
                heading: m.best_chunk.heading,
                heading_path: m.best_chunk.heading_path,
                line_start: m.best_chunk.line_start,
                line_end: m.best_chunk.line_end,
                est_tokens: m.best_chunk.est_tokens,
                ...(m.best_chunk.score !== undefined ? { score: m.best_chunk.score } : {}),
              },
            }
          : m
      );
      return NextResponse.json(filterTextResults(sanitizedMatches, effectiveIncludeJournal));
    }

    const results = search({
      query: parsedFilters.textQuery,
      ...(parsedFilters.tags.length > 0 ? { tags: parsedFilters.tags } : {}),
      ...(parsedFilters.content_class !== undefined ? { content_class: parsedFilters.content_class } : {}),
      ...(parsedFilters.favorite ? { favorite: true } : {}),
      exclude_journal: !effectiveIncludeJournal,
    });
    return NextResponse.json(filterTextResults(results, effectiveIncludeJournal));
  } catch (e: any) {
    if (e instanceof FtsQueryError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    throw e;
  }
}

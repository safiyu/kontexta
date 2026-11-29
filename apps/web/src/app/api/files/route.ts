import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { statSync, openSync, readSync, closeSync } from "node:fs";
import { listFiles, createFile, getTagsForFiles, getDatabase } from "kxta-core";
import type { FileFilters } from "kxta-core";
import { DATA_DIR, ensureDbInitialized } from "@/lib/db-init";

// Sample the head to detect ASCII-vs-multi-byte; pick bytes/4 or bytes/3.
// Only used for rows with no inline content (disk-only files).
function estimateTokens(filePath: string, sizeBytes: number): number {
  if (sizeBytes <= 0) return 1;
  const sampleSize = Math.min(4096, sizeBytes);
  let mostlyAscii = true;
  if (sampleSize >= 256) {
    let fd: number | null = null;
    try {
      fd = openSync(filePath, "r");
      const buf = Buffer.alloc(sampleSize);
      readSync(fd, buf, 0, sampleSize, 0);
      mostlyAscii = buf.toString("utf-8").length > sampleSize * 0.7;
    } catch {} finally {
      if (fd !== null) try { closeSync(fd); } catch {}
    }
  }
  return Math.max(1, Math.ceil(sizeBytes / (mostlyAscii ? 4 : 3)));
}

// Same heuristic as estimateTokensFromString, computed from SQLite-side byte/char
// lengths so the (potentially large) inline bodies never cross into JS.
function estimateTokensFromLengths(bytes: number, chars: number): number {
  if (bytes <= 0) return 1;
  const mostlyAscii = chars > bytes * 0.7;
  return Math.max(1, Math.ceil(bytes / (mostlyAscii ? 4 : 3)));
}

const DEFAULT_FILE_LIST_LIMIT = 5000;
const MAX_FILE_LIST_LIMIT = 50000;

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = req.nextUrl;
  const projectId = searchParams.get("project_id");
  const tag = searchParams.get("tag");
  const favorite = searchParams.get("favorite");
  const folder = searchParams.get("folder");
  const limitParam = searchParams.get("limit");

  const filters: FileFilters = {};
  if (limitParam !== null) {
    const n = Number(limitParam);
    if (!Number.isInteger(n) || n <= 0 || n > MAX_FILE_LIST_LIMIT) {
      return NextResponse.json(
        { error: `limit must be a positive integer <= ${MAX_FILE_LIST_LIMIT}` },
        { status: 400 }
      );
    }
    filters.limit = n;
  } else {
    filters.limit = DEFAULT_FILE_LIST_LIMIT;
  }

  if (projectId !== null) {
    // "none" = KB files (project_id IS NULL); anything else must be a real id.
    if (projectId === "none") {
      filters.project_id = null;
    } else {
      const n = Number(projectId);
      if (!Number.isInteger(n) || n < 0) {
        return NextResponse.json(
          { error: `Invalid project_id: ${projectId}` },
          { status: 400 }
        );
      }
      filters.project_id = n;
    }
  }
  if (tag) filters.tag = tag;
  if (favorite) filters.favorite = favorite === "true";
  if (folder) filters.folder = folder;
  filters.include_content = false;

  const files = listFiles({ dataDir: DATA_DIR, filters });

  // Bulk-fetch tags + favorites in one shot to avoid N+1 queries.
  const ids = files.map((f) => f.id);
  const tagMap = getTagsForFiles(ids);
  const db = getDatabase();
  const favSet = new Set<number>();
  if (ids.length > 0) {
    const placeholders = ids.map(() => "?").join(",");
    const favRows = db
      .prepare(`SELECT file_id FROM favorites WHERE file_id IN (${placeholders})`)
      .all(...ids) as { file_id: number }[];
    for (const r of favRows) favSet.add(r.file_id);
  }

  const annotated = files.map((f) => {
    let size_bytes: number | null = null;
    let est_tokens: number | null = null;
    if (typeof f.content_bytes === "number") {
      size_bytes = f.content_bytes;
      est_tokens = estimateTokensFromLengths(f.content_bytes, f.content_chars ?? f.content_bytes);
    } else {
      try {
        size_bytes = statSync(f.path).size;
        est_tokens = estimateTokens(f.path, size_bytes);
      } catch {}
    }
    const {
      content: _omittedContent,
      content_bytes: _omittedBytes,
      content_chars: _omittedChars,
      ...rest
    } = f;
    return {
      ...rest,
      size_bytes,
      est_tokens,
      tags: tagMap.get(f.id) ?? [],
      favorite: favSet.has(f.id),
    };
  });

  return NextResponse.json(annotated);
}

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  // Explicit allowlist: never spread the raw body into createFile, otherwise
  // a client can forge `sourcePath` (provenance spoofing for clipUrl dedup)
  // or pass arbitrary fields that createFile may grow to honor later.
  const b = (body ?? {}) as Record<string, unknown>;
  const title = typeof b.title === "string" ? b.title : undefined;
  const content = typeof b.content === "string" ? b.content : undefined;
  const destination =
    b.destination === "knowledge" || b.destination === "project" || b.destination === "kontexta"
      ? b.destination
      : undefined;
  const projectId =
    typeof b.projectId === "number" && Number.isInteger(b.projectId) && b.projectId > 0
      ? b.projectId
      : undefined;
  let folder = typeof b.folder === "string" ? b.folder : undefined;
  const tags = Array.isArray(b.tags) && b.tags.every((t) => typeof t === "string")
    ? (b.tags as string[])
    : undefined;
  const format = b.format === "md" || b.format === "mmd" || b.format === "html" ? b.format : undefined;
  const kind = b.kind === "dictionary" || b.kind === "note" ? b.kind : undefined;

  if (title === undefined || content === undefined || destination === undefined) {
    return NextResponse.json(
      { error: "title, content, and destination are required" },
      { status: 400 }
    );
  }
  if ((destination === "project" || destination === "kontexta") && projectId === undefined) {
    return NextResponse.json(
      { error: "projectId required for project/kontexta destination" },
      { status: 400 }
    );
  }
  if (destination === "knowledge") {
    if (!kind) {
      return NextResponse.json(
        { error: "kind is required for KB writes: must be 'dictionary' or 'note'" },
        { status: 400 }
      );
    }
    // Skip the rewrite when the caller already targeted a class-scoped subfolder OR a non-KB bucket (html/mermaid/journal) whose layout forbids nesting under knowledge/.
    const norm = folder?.replace(/^\/+|\/+$/g, "") ?? "";
    const preservedFolder =
      norm === "knowledge/dictionary" || norm.startsWith("knowledge/dictionary/") ||
      norm === "knowledge/notes" || norm.startsWith("knowledge/notes/") ||
      norm === "knowledge/urlclips" || norm.startsWith("knowledge/urlclips/") ||
      norm === "journal" || norm.startsWith("journal/") ||
      norm === "html" || norm.startsWith("html/") ||
      norm === "mermaid" || norm.startsWith("mermaid/");
    if (!preservedFolder) {
      const classRoot = kind === "dictionary" ? "knowledge/dictionary" : "knowledge/notes";
      folder = norm ? `${classRoot}/${norm}` : classRoot;
    }
  }

  try {
    const file = await createFile({
      title,
      content,
      destination,
      projectId,
      folder,
      tags,
      format,
      dataDir: DATA_DIR,
    } as any);
    return NextResponse.json(file, { status: 201 });
  } catch (error: any) {
    console.error("createFile failed:", error);
    return NextResponse.json(
      { error: error?.message ?? "Failed to create file" },
      { status: 400 }
    );
  }
}

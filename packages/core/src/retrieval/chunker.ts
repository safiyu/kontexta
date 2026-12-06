import { createHash } from "node:crypto";
import type Database from "../db/sqlite.js";
import { getDatabase } from "../db/index.js";
import { parseOutline } from "../files/sections.js";
import { estimateTokensFromString } from "../util/tokens.js";
import { invalidateVectorSlabCache } from "./vectors.js";

export interface TextChunk {
  chunk_index: number;
  heading: string;
  heading_path: string;
  line_start: number;
  line_end: number;
  content: string;
  est_tokens: number;
  content_hash: string;
}

export interface ChunkOptions {
  maxChars?: number;
  overlapChars?: number;
  db?: Database.Database;
}

const DEFAULT_MAX_CHARS = 1600;
const DEFAULT_OVERLAP_CHARS = 150;

function hashChunk(headingPath: string, content: string): string {
  return createHash("sha256")
    .update(headingPath)
    .update("\n")
    .update(content)
    .digest("hex");
}

function splitSectionLines(
  lines: string[],
  startLine1Based: number,
  maxChars: number,
  overlapChars: number
): Array<{ text: string; lineStart: number; lineEnd: number }> {
  const joined = lines.join("\n").trim();
  if (!joined) return [];
  if (joined.length <= maxChars) {
    return [{ text: joined, lineStart: startLine1Based, lineEnd: startLine1Based + lines.length - 1 }];
  }

  const slices: Array<{ text: string; lineStart: number; lineEnd: number }> = [];
  let idx = 0;

  while (idx < lines.length) {
    let charCount = 0;
    let end = idx;

    while (end < lines.length) {
      const addLen = lines[end].length + (end > idx ? 1 : 0);
      if (end > idx && charCount + addLen > maxChars) break;
      charCount += addLen;
      end++;
    }

    // Handle a single line that by itself exceeds maxChars (e.g., unwrapped paragraphs or minified blobs)
    if (end === idx + 1 && lines[idx].length > maxChars) {
      const longLine = lines[idx];
      let pos = 0;
      while (pos < longLine.length) {
        let sliceEnd = Math.min(pos + maxChars, longLine.length);
        if (sliceEnd < longLine.length) {
          const half = pos + Math.floor((sliceEnd - pos) / 2);
          for (let k = sliceEnd - 1; k >= half; k--) {
            if (/\s/.test(longLine[k])) {
              sliceEnd = k;
              break;
            }
          }
          if (sliceEnd <= pos) sliceEnd = pos + maxChars;
        }
        const piece = longLine.slice(pos, sliceEnd).trim();
        if (piece.length > 0) {
          slices.push({
            text: piece,
            lineStart: startLine1Based + idx,
            lineEnd: startLine1Based + idx,
          });
        }
        if (sliceEnd >= longLine.length) break;
        let nextPos = Math.max(pos + 1, sliceEnd - overlapChars);
        if (nextPos > pos + 1 && nextPos < sliceEnd) {
          while (nextPos < sliceEnd && !/\s/.test(longLine[nextPos - 1])) {
            nextPos++;
          }
          if (nextPos >= sliceEnd) {
            nextPos = Math.max(pos + 1, sliceEnd - overlapChars);
          }
        }
        pos = nextPos > pos ? nextPos : sliceEnd;
      }
      idx++;
      continue;
    }

    // Prefer breaking at a blank line boundary in the second half of the window
    if (end < lines.length && end - idx > 4) {
      const midpoint = idx + Math.floor((end - idx) / 2);
      for (let k = end - 1; k >= midpoint; k--) {
        if (lines[k].trim() === "") {
          end = k + 1;
          break;
        }
      }
    }

    const chunkLines = lines.slice(idx, end);
    const chunkText = chunkLines.join("\n").trim();
    if (chunkText.length > 0) {
      slices.push({
        text: chunkText,
        lineStart: startLine1Based + idx,
        lineEnd: startLine1Based + end - 1,
      });
    }

    if (end >= lines.length) break;

    // Step back up to overlapChars of lines for continuity while guaranteeing forward progress
    let overlapLen = 0;
    let nextIdx = end;
    while (nextIdx > idx + 1) {
      const prevLineLen = lines[nextIdx - 1].length + 1;
      if (overlapLen + prevLineLen > overlapChars) break;
      overlapLen += prevLineLen;
      nextIdx--;
    }
    idx = nextIdx > idx ? nextIdx : end;
  }

  return slices;
}

/**
 * Split a markdown/text document into heading-aware chunks.
 * Each heading owns only its direct body up to the next heading of any level
 * (avoiding parent/child duplication), while retaining hierarchical `heading_path`.
 */
export function chunkDocument(
  title: string,
  content: string,
  opts: ChunkOptions = {}
): TextChunk[] {
  const maxChars = Math.max(200, opts.maxChars ?? DEFAULT_MAX_CHARS);
  const overlapChars = Math.max(0, Math.min(opts.overlapChars ?? DEFAULT_OVERLAP_CHARS, Math.floor(maxChars / 2)));

  const normalizedTitle = title.trim() || "Untitled";
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return [
      {
        chunk_index: 0,
        heading: normalizedTitle,
        heading_path: normalizedTitle,
        line_start: 1,
        line_end: 1,
        content: normalizedTitle,
        est_tokens: estimateTokensFromString(normalizedTitle),
        content_hash: hashChunk(normalizedTitle, normalizedTitle),
      },
    ];
  }

  const lines = normalized.split("\n");
  const outline = parseOutline(normalized);

  interface RawSection {
    heading: string;
    headingPath: string;
    startLineIdx: number; // 0-based
    endLineIdx: number; // exclusive 0-based
  }

  const rawSections: RawSection[] = [];
  const firstHeadingIdx = outline.length > 0 ? outline[0].line - 1 : lines.length;

  if (firstHeadingIdx > 0) {
    rawSections.push({
      heading: normalizedTitle,
      headingPath: normalizedTitle,
      startLineIdx: 0,
      endLineIdx: firstHeadingIdx,
    });
  }

  const stack: Array<{ level: number; text: string }> = [];
  for (let i = 0; i < outline.length; i++) {
    const node = outline[i];
    while (stack.length > 0 && stack[stack.length - 1].level >= node.level) {
      stack.pop();
    }
    stack.push({ level: node.level, text: node.text });

    const startLineIdx = node.line - 1;
    const endLineIdx = i + 1 < outline.length ? outline[i + 1].line - 1 : lines.length;
    rawSections.push({
      heading: node.text,
      headingPath: stack.map((s) => s.text).join(" > "),
      startLineIdx,
      endLineIdx,
    });
  }

  const out: TextChunk[] = [];
  for (const sec of rawSections) {
    const secLines = lines.slice(sec.startLineIdx, sec.endLineIdx);
    const pieces = splitSectionLines(secLines, sec.startLineIdx + 1, maxChars, overlapChars);
    for (const piece of pieces) {
      out.push({
        chunk_index: out.length,
        heading: sec.heading,
        heading_path: sec.headingPath,
        line_start: piece.lineStart,
        line_end: piece.lineEnd,
        content: piece.text,
        est_tokens: estimateTokensFromString(piece.text),
        content_hash: hashChunk(sec.headingPath, piece.text),
      });
    }
  }

  if (out.length === 0) {
    return [
      {
        chunk_index: 0,
        heading: normalizedTitle,
        heading_path: normalizedTitle,
        line_start: 1,
        line_end: lines.length,
        content: normalized.trim() || normalizedTitle,
        est_tokens: estimateTokensFromString(normalized.trim() || normalizedTitle),
        content_hash: hashChunk(normalizedTitle, normalized.trim() || normalizedTitle),
      },
    ];
  }

  return out;
}

/**
 * Re-chunk a file in SQLite, preserving cached embedding BLOBs for any
 * chunks whose `content_hash` did not change.
 */
export function syncFileChunks(
  fileId: number,
  title: string,
  content: string,
  opts?: ChunkOptions
): number {
  const db = opts?.db ?? getDatabase();
  const chunks = chunkDocument(title, content, opts);

  const existingRows = db
    .prepare(
      `SELECT content_hash, embedding, embedding_model, embedding_dim
       FROM file_chunks
       WHERE file_id = ? AND embedding IS NOT NULL`
    )
    .all(fileId) as Array<{
    content_hash: string;
    embedding: Buffer;
    embedding_model: string | null;
    embedding_dim: number | null;
  }>;

  const cachedByHash = new Map<
    string,
    { embedding: Buffer; embedding_model: string | null; embedding_dim: number | null }
  >();
  for (const row of existingRows) {
    if (!cachedByHash.has(row.content_hash)) {
      cachedByHash.set(row.content_hash, {
        embedding: row.embedding,
        embedding_model: row.embedding_model,
        embedding_dim: row.embedding_dim,
      });
    }
  }

  const deleteStmt = db.prepare("DELETE FROM file_chunks WHERE file_id = ?");
  const insertStmt = db.prepare(
    `INSERT INTO file_chunks (
       file_id, chunk_index, heading, heading_path, line_start, line_end,
       content, est_tokens, content_hash, embedding, embedding_model, embedding_dim, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  );

  db.transaction(() => {
    deleteStmt.run(fileId);
    for (const c of chunks) {
      const cached = cachedByHash.get(c.content_hash);
      insertStmt.run(
        fileId,
        c.chunk_index,
        c.heading,
        c.heading_path,
        c.line_start,
        c.line_end,
        c.content,
        c.est_tokens,
        c.content_hash,
        cached ? cached.embedding : null,
        cached ? cached.embedding_model : null,
        cached ? cached.embedding_dim : null
      );
    }
  })();

  invalidateVectorSlabCache();
  return chunks.length;
}

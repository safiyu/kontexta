import { existsSync, readFileSync } from "node:fs";
import type Database from "../db/sqlite.js";
import { getDatabase } from "../db/index.js";
import { EMBEDDING_MODEL_ID, embedTexts, type EmbedFn } from "../inference/embeddings.js";
import { syncFileChunks } from "./chunker.js";

const MAX_EMBED_PASSAGE_CHARS = 1200;

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(2);
  new DataView(buf).setInt16(0, 256, true);
  return new Int16Array(buf)[0] === 256;
})();

export interface VectorSlab {
  count: number;
  dim: number;
  chunkIds: Int32Array;
  fileIds: Int32Array;
  data: Float32Array;
}

interface CachedSlabEntry {
  db: Database.Database;
  signature: string;
  slab: VectorSlab;
}

const slabCache = new Map<string, CachedSlabEntry>();

export function invalidateVectorSlabCache(): void {
  slabCache.clear();
}

export interface EmbeddingStats {
  total_files: number;
  chunked_files: number;
  total_chunks: number;
  embedded_chunks: number;
  model_id: string;
}

export interface BackfillResult {
  chunked_files: number;
  embedded_chunks: number;
  pending_chunks: number;
  model_available: boolean;
}

export interface BackfillOptions {
  fileIds?: number[];
  embedFn?: EmbedFn;
  modelId?: string;
  maxEmbed?: number;
  batchSize?: number;
}

/**
 * L2-normalizes a vector and packs it into an IEEE-754 little-endian Float32 Buffer
 * (wire-compatible with sqlite-vec float32 blobs).
 */
export function encodeVector(vec: number[]): Buffer {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);

  const buf = Buffer.allocUnsafe(vec.length * 4);
  for (let i = 0; i < vec.length; i++) {
    const val = norm > 0 ? vec[i] / norm : 0;
    buf.writeFloatLE(val, i * 4);
  }
  return buf;
}

/**
 * Decodes a little-endian Float32 Buffer back into a Float32Array.
 * Uses a zero-copy typed-array view on little-endian CPUs when 4-byte aligned.
 */
export function decodeVector(buf: Buffer): Float32Array {
  const count = buf.byteLength >>> 2;
  if (IS_LITTLE_ENDIAN && (buf.byteOffset & 3) === 0) {
    return new Float32Array(buf.buffer, buf.byteOffset, count);
  }
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = buf.readFloatLE(i * 4);
  }
  return out;
}

/**
 * Loads and caches all non-null chunk embeddings for `modelId` into a single
 * contiguous `Float32Array` slab with parallel `Int32Array` chunk/file ID arrays.
 * Keyed by `(db, modelId, count, max_id, max_updated_at)` so repeat searches
 * incur zero SQLite BLOB reads and zero per-chunk Float32 allocations.
 */
export function getCachedVectorSlab(
  modelId: string = EMBEDDING_MODEL_ID,
  db: Database.Database = getDatabase()
): VectorSlab | null {
  const meta = db
    .prepare(
      `SELECT COUNT(*) AS cnt, MAX(id) AS max_id, MAX(updated_at) AS max_u
       FROM file_chunks
       WHERE embedding IS NOT NULL AND (embedding_model IS NULL OR embedding_model = ?)`
    )
    .get(modelId) as { cnt: number; max_id: number | null; max_u: string | null } | undefined;

  if (!meta || meta.cnt === 0) {
    slabCache.delete(modelId);
    return null;
  }

  const signature = `${meta.cnt}|${meta.max_id ?? 0}|${meta.max_u ?? ""}`;
  const cached = slabCache.get(modelId);
  if (cached && cached.db === db && cached.signature === signature) {
    return cached.slab;
  }

  const rows = db
    .prepare(
      `SELECT id AS chunk_id, file_id, embedding
       FROM file_chunks
       WHERE embedding IS NOT NULL AND (embedding_model IS NULL OR embedding_model = ?)
       ORDER BY id ASC`
    )
    .all(modelId) as Array<{ chunk_id: number; file_id: number; embedding: Buffer | null }>;

  let dim = 0;
  for (let i = 0; i < rows.length; i++) {
    const emb = rows[i].embedding;
    if (emb && emb.byteLength >= 4) {
      dim = emb.byteLength >>> 2;
      break;
    }
  }
  if (dim === 0) {
    slabCache.delete(modelId);
    return null;
  }

  const chunkIds = new Int32Array(rows.length);
  const fileIds = new Int32Array(rows.length);
  const data = new Float32Array(rows.length * dim);
  let validCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r.embedding || (r.embedding.byteLength >>> 2) !== dim) continue;
    const vec = decodeVector(r.embedding);
    chunkIds[validCount] = r.chunk_id;
    fileIds[validCount] = r.file_id;
    data.set(vec, validCount * dim);
    validCount++;
  }

  if (validCount === 0) {
    slabCache.delete(modelId);
    return null;
  }

  const slab: VectorSlab = {
    count: validCount,
    dim,
    chunkIds: validCount === chunkIds.length ? chunkIds : chunkIds.subarray(0, validCount),
    fileIds: validCount === fileIds.length ? fileIds : fileIds.subarray(0, validCount),
    data: validCount === chunkIds.length ? data : data.subarray(0, validCount * dim),
  };

  slabCache.set(modelId, { db, signature, slab });
  return slab;
}

/**
 * Dot product between two equal-length vectors (equals cosine similarity when unit-normalized).
 */
export function dotProduct(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

/** Fast 1-row check for whether at least one chunk embedding exists in SQLite. */
export function hasAnyEmbeddings(modelId?: string): boolean {
  try {
    const db = getDatabase();
    const row = modelId
      ? db
          .prepare(
            "SELECT 1 FROM file_chunks WHERE embedding IS NOT NULL AND (embedding_model IS NULL OR embedding_model = ?) LIMIT 1"
          )
          .get(modelId)
      : db.prepare("SELECT 1 FROM file_chunks WHERE embedding IS NOT NULL LIMIT 1").get();
    return Boolean(row);
  } catch {
    return false;
  }
}

export function getEmbeddingStats(modelId: string = EMBEDDING_MODEL_ID): EmbeddingStats {
  const db = getDatabase();
  const totalFiles = (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
  const chunkedFiles = (
    db.prepare("SELECT COUNT(DISTINCT file_id) AS n FROM file_chunks").get() as { n: number }
  ).n;
  const totalChunks = (
    db.prepare("SELECT COUNT(*) AS n FROM file_chunks").get() as { n: number }
  ).n;
  const embeddedChunks = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM file_chunks WHERE embedding IS NOT NULL AND (embedding_model IS NULL OR embedding_model = ?)"
      )
      .get(modelId) as { n: number }
  ).n;

  return {
    total_files: totalFiles,
    chunked_files: chunkedFiles,
    total_chunks: totalChunks,
    embedded_chunks: embeddedChunks,
    model_id: modelId,
  };
}

function loadFileBodyForChunking(
  fileId: number,
  inlineContent: string | null,
  path: string
): string | null {
  if (typeof inlineContent === "string") return inlineContent;
  const db = getDatabase();
  const ftsRow = db
    .prepare("SELECT content FROM fts_index WHERE rowid = ?")
    .get(fileId) as { content: string | null } | undefined;
  if (typeof ftsRow?.content === "string") return ftsRow.content;
  if (path && existsSync(path)) {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Ensures files are split into `file_chunks` and lazily embeds chunks missing vectors
 * for the active embedding model. Gracefully returns `model_available: false` if
 * local ONNX inference is unavailable.
 */
export async function ensureChunksAndEmbeddings(
  opts: BackfillOptions = {}
): Promise<BackfillResult> {
  const db = getDatabase();
  const modelId = opts.modelId ?? EMBEDDING_MODEL_ID;
  const embedFn = opts.embedFn ?? embedTexts;
  const maxEmbed = Math.max(0, opts.maxEmbed ?? 200);
  const batchSize = Math.max(1, opts.batchSize ?? 16);

  // Step A: chunk any files missing from file_chunks
  let unchunkedSql = `
    SELECT f.id, f.title, f.path, f.content
    FROM files f
    WHERE NOT EXISTS (SELECT 1 FROM file_chunks c WHERE c.file_id = f.id)
  `;
  const unchunkedParams: any[] = [];
  if (opts.fileIds && opts.fileIds.length > 0) {
    unchunkedSql += ` AND f.id IN (${opts.fileIds.map(() => "?").join(",")})`;
    unchunkedParams.push(...opts.fileIds);
  }
  unchunkedSql += " ORDER BY f.updated_at DESC, f.id DESC";

  const unchunked = db.prepare(unchunkedSql).all(...unchunkedParams) as Array<{
    id: number;
    title: string;
    path: string;
    content: string | null;
  }>;

  let chunkedFiles = 0;
  for (const f of unchunked) {
    const body = loadFileBodyForChunking(f.id, f.content, f.path);
    if (body === null) continue;
    syncFileChunks(f.id, f.title, body);
    chunkedFiles++;
  }

  // Step B: embed chunks missing vectors or embedded by a different model
  let pendingSql = `
    SELECT c.id, c.heading_path, c.content, f.title
    FROM file_chunks c
    JOIN files f ON f.id = c.file_id
    WHERE (c.embedding IS NULL OR c.embedding_model IS NULL OR c.embedding_model != ?)
  `;
  const pendingParams: any[] = [modelId];
  if (opts.fileIds && opts.fileIds.length > 0) {
    pendingSql += ` AND c.file_id IN (${opts.fileIds.map(() => "?").join(",")})`;
    pendingParams.push(...opts.fileIds);
  }
  pendingSql += " ORDER BY f.updated_at DESC, c.chunk_index ASC LIMIT ?";
  pendingParams.push(maxEmbed);

  const pendingRows = maxEmbed > 0
    ? (db.prepare(pendingSql).all(...pendingParams) as Array<{
        id: number;
        heading_path: string;
        content: string;
        title: string;
      }>)
    : [];

  if (pendingRows.length === 0) {
    const totalPending = (
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM file_chunks WHERE embedding IS NULL OR embedding_model IS NULL OR embedding_model != ?"
        )
        .get(modelId) as { n: number }
    ).n;
    return {
      chunked_files: chunkedFiles,
      embedded_chunks: 0,
      pending_chunks: totalPending,
      model_available: true,
    };
  }

  const updateStmt = db.prepare(
    `UPDATE file_chunks
     SET embedding = ?, embedding_model = ?, embedding_dim = ?, updated_at = datetime('now')
     WHERE id = ?`
  );

  let embeddedCount = 0;
  let modelAvailable = true;

  for (let i = 0; i < pendingRows.length; i += batchSize) {
    const slice = pendingRows.slice(i, i + batchSize);
    const passages = slice.map((r) => {
      const prefix =
        r.heading_path && r.heading_path !== r.title
          ? `${r.title} > ${r.heading_path}`
          : r.title;
      return `${prefix}\n${r.content}`.slice(0, MAX_EMBED_PASSAGE_CHARS);
    });

    let vectors: number[][] | null = null;
    try {
      vectors = await embedFn(passages);
    } catch {
      vectors = null;
    }

    if (!vectors || vectors.length !== slice.length) {
      modelAvailable = false;
      break;
    }

    db.transaction(() => {
      for (let j = 0; j < slice.length; j++) {
        const vec = vectors![j];
        if (!Array.isArray(vec) || vec.length === 0) continue;
        updateStmt.run(encodeVector(vec), modelId, vec.length, slice[j].id);
        embeddedCount++;
      }
    })();
  }

  const remainingPending = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM file_chunks WHERE embedding IS NULL OR embedding_model IS NULL OR embedding_model != ?"
      )
      .get(modelId) as { n: number }
  ).n;

  if (embeddedCount > 0) {
    invalidateVectorSlabCache();
  }

  return {
    chunked_files: chunkedFiles,
    embedded_chunks: embeddedCount,
    pending_chunks: remainingPending,
    model_available: modelAvailable,
  };
}

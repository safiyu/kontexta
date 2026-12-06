import { getDatabase } from "../db/index.js";
import { EMBEDDING_MODEL_ID, embedTexts, type EmbedFn } from "../inference/embeddings.js";
import { FtsQueryError, search, type FileRecordWithRank } from "../metadata/index.js";
import type { SearchFilters } from "../types.js";
import {
  decodeVector,
  dotProduct,
  ensureChunksAndEmbeddings,
  getCachedVectorSlab,
  hasAnyEmbeddings,
} from "./vectors.js";

export interface BestChunkHit {
  chunk_id: number;
  chunk_index: number;
  heading: string;
  heading_path: string;
  line_start: number;
  line_end: number;
  content: string;
  est_tokens: number;
  score?: number;
}

export interface HybridMatch extends FileRecordWithRank {
  rrf_score: number;
  vector_score?: number;
  match_source: "hybrid" | "bm25" | "vector";
  best_chunk?: BestChunkHit;
}

export interface HybridSearchFilters extends SearchFilters {
  embedFn?: EmbedFn;
  modelId?: string;
  /** RRF smoothing constant (default 60). */
  rrf_k?: number;
  bm25_weight?: number;
  vector_weight?: number;
  /** Minimum cosine/dot score for vector hits (default 0.25). */
  min_vector_score?: number;
  /** Skip lazy chunk/embedding backfill on query (default false). */
  skip_backfill?: boolean;
  /** Max chunks to lazily embed during a query (default 48). */
  max_backfill?: number;
}

export interface HybridSearchResult {
  matches: HybridMatch[];
  mode: "hybrid" | "bm25_fallback";
  embedded_chunks: number;
}

const QUERY_EMBED_CACHE_MAX = 64;
const queryEmbedCache = new Map<string, Float32Array>();

function getCachedQueryEmbed(key: string): Float32Array | null {
  const hit = queryEmbedCache.get(key);
  if (!hit) return null;
  queryEmbedCache.delete(key);
  queryEmbedCache.set(key, hit);
  return hit;
}

function setCachedQueryEmbed(key: string, vec: Float32Array): void {
  if (queryEmbedCache.has(key)) queryEmbedCache.delete(key);
  else if (queryEmbedCache.size >= QUERY_EMBED_CACHE_MAX) {
    const oldest = queryEmbedCache.keys().next().value;
    if (oldest !== undefined) queryEmbedCache.delete(oldest);
  }
  queryEmbedCache.set(key, vec);
}

function normalizeUnit(vec: number[]): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) out[i] = norm > 0 ? vec[i] / norm : 0;
  return out;
}

function sanitizeFtsFallback(raw: string): string {
  return raw.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
}

function buildFileFilterSql(filters: SearchFilters): { clause: string; params: any[] } {
  let clause = "";
  const params: any[] = [];

  if (filters.project_id !== undefined) {
    if (filters.project_id === null) {
      clause += " AND f.project_id IS NULL";
    } else {
      clause += " AND f.project_id = ?";
      params.push(filters.project_id);
    }
  }

  if (filters.favorite) {
    clause += " AND EXISTS (SELECT 1 FROM favorites WHERE favorites.file_id = f.id)";
  }

  if (filters.tags && filters.tags.length > 0) {
    for (const tag of filters.tags) {
      clause += ` AND EXISTS (
        SELECT 1 FROM file_tags
        JOIN tags ON tags.id = file_tags.tag_id
        WHERE file_tags.file_id = f.id AND tags.name = ?
      )`;
      params.push(tag);
    }
  }

  if (filters.content_class !== undefined) {
    if (filters.content_class === null) {
      clause += " AND f.content_class IS NULL";
    } else {
      clause += " AND f.content_class = ?";
      params.push(filters.content_class);
    }
  }

  if (filters.exclude_journal) {
    clause += ` AND NOT (
      COALESCE(f.content_class, '') = 'journal'
      OR (
        f.project_id IS NULL
        AND (
          f.path LIKE '%/knowledge/journal/%'
          OR f.path LIKE '%\\knowledge\\journal\\%'
          OR f.path LIKE 'knowledge/journal/%'
        )
      )
    )`;
  }

  return { clause, params };
}

/**
 * Selects the best-matching heading-aware chunk per file using query term
 * matches against heading_path (weighted) and chunk content, falling back
 * to chunk 0 when no query tokens match.
 */
export function selectBestLexicalChunk(
  fileIds: number[],
  query: string
): Map<number, BestChunkHit> {
  const bestByFile = new Map<number, BestChunkHit>();
  if (fileIds.length === 0) return bestByFile;

  const uniqueIds = Array.from(new Set(fileIds));
  const rawTokens = query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  const tokens = Array.from(new Set(rawTokens));

  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT
         id AS chunk_id, file_id, chunk_index, heading, heading_path,
         line_start, line_end, content AS chunk_content, est_tokens
       FROM file_chunks
       WHERE file_id IN (${uniqueIds.map(() => "?").join(",")})
       ORDER BY file_id ASC, chunk_index ASC`
    )
    .all(...uniqueIds) as Array<{
    chunk_id: number;
    file_id: number;
    chunk_index: number;
    heading: string;
    heading_path: string;
    line_start: number;
    line_end: number;
    chunk_content: string;
    est_tokens: number;
  }>;

  const bestScoreByFile = new Map<number, number>();
  for (const r of rows) {
    let score = 0;
    if (tokens.length > 0) {
      const hLower = r.heading_path.toLowerCase();
      const cLower = r.chunk_content.toLowerCase();
      for (const t of tokens) {
        if (hLower.includes(t)) score += 3;
        if (cLower.includes(t)) score += 1;
      }
    }
    const prevScore = bestScoreByFile.get(r.file_id);
    if (prevScore === undefined || score > prevScore) {
      bestScoreByFile.set(r.file_id, score);
      bestByFile.set(r.file_id, {
        chunk_id: r.chunk_id,
        chunk_index: r.chunk_index,
        heading: r.heading,
        heading_path: r.heading_path,
        line_start: r.line_start,
        line_end: r.line_end,
        content: r.chunk_content,
        est_tokens: r.est_tokens,
      });
    }
  }

  return bestByFile;
}

function makeExcerpt(content: string): string {
  const collapsed = content.replace(/\s+/g, " ").trim();
  return collapsed.length > 220 ? `${collapsed.slice(0, 217)}…` : collapsed;
}

/**
 * Offline hybrid search fusing SQLite FTS5 BM25 and local Float32 vector similarity
 * via Reciprocal Rank Fusion (RRF), plus best-matching heading-aware chunk metadata.
 */
export async function hybridSearch(
  filters: HybridSearchFilters
): Promise<HybridSearchResult> {
  if (typeof filters.query !== "string" || filters.query.trim().length === 0) {
    throw new FtsQueryError("query must be a non-empty string");
  }

  const limit =
    Number.isInteger(filters.limit) && (filters.limit as number) > 0
      ? Math.min(filters.limit as number, 1000)
      : 50;
  const poolLimit = Math.max(limit * 2, 50);

  // 1. BM25 leg (fallback to token-sanitized FTS query if raw query has FTS syntax errors)
  let bm25Hits: FileRecordWithRank[] = [];
  let bm25SyntaxError: FtsQueryError | null = null;
  try {
    bm25Hits = search({ ...filters, limit: poolLimit, raw_bm25_order: true });
  } catch (e: any) {
    if (e instanceof FtsQueryError) {
      bm25SyntaxError = e;
      const safe = sanitizeFtsFallback(filters.query);
      if (safe) {
        try {
          bm25Hits = search({ ...filters, query: safe, limit: poolLimit, raw_bm25_order: true });
          bm25SyntaxError = null;
        } catch {
          bm25Hits = [];
        }
      }
    } else {
      throw e;
    }
  }

  // 2. Vector leg (lazy backfill + query embedding)
  const embedFn = filters.embedFn ?? embedTexts;
  const modelId = filters.modelId ?? EMBEDDING_MODEL_ID;
  let embeddedChunks = 0;

  if (!filters.skip_backfill) {
    try {
      const bf = await ensureChunksAndEmbeddings({
        embedFn,
        modelId,
        maxEmbed: filters.max_backfill ?? 48,
      });
      embeddedChunks = bf.embedded_chunks;
    } catch {
      // Non-fatal
    }
  }

  let queryVec: Float32Array | null = null;
  if (hasAnyEmbeddings(modelId)) {
    const cacheKey = `${modelId}\0${filters.query}`;
    const canCacheQuery = !filters.embedFn;
    if (canCacheQuery) {
      queryVec = getCachedQueryEmbed(cacheKey);
    }
    if (!queryVec) {
      try {
        const qOut = await embedFn([filters.query]);
        if (qOut && qOut[0] && qOut[0].length > 0) {
          queryVec = normalizeUnit(qOut[0]);
          if (canCacheQuery) setCachedQueryEmbed(cacheKey, queryVec);
        }
      } catch {
        queryVec = null;
      }
    }
  }

  // If neither vector nor sanitized BM25 could run and raw FTS failed, surface FtsQueryError
  if (!queryVec && bm25SyntaxError) {
    throw bm25SyntaxError;
  }

  const db = getDatabase();
  const { clause, params } = buildFileFilterSql(filters);

  type ChunkRow = {
    chunk_id: number;
    file_id: number;
    chunk_index: number;
    heading: string;
    heading_path: string;
    line_start: number;
    line_end: number;
    chunk_content: string;
    est_tokens: number;
    embedding: Buffer | null;
    embedding_model: string | null;
    path: string;
    title: string;
    project_id: number | null;
    storage_type: FileRecordWithRank["storage_type"];
    content_class: FileRecordWithRank["content_class"];
    source_path: string | null;
    content_hash: string | null;
    gid: string | null;
    created_at: string;
    updated_at: string;
  };

  const bestChunkByFile = new Map<number, BestChunkHit>();
  const vectorHitRows = new Map<number, ChunkRow>();
  const minVecScore = filters.min_vector_score ?? 0.25;

  if (queryVec) {
    // Stage 1: score directly over the cached contiguous Float32Array slab
    const bestMetaByFile = new Map<number, { chunk_id: number; score: number }>();
    const slab = getCachedVectorSlab(modelId, db);

    if (slab && slab.dim === queryVec.length) {
      let allowedFileIds: Set<number> | null = null;
      if (clause.length > 0) {
        allowedFileIds = new Set<number>();
        const allowedRows = db
          .prepare(`SELECT f.id FROM files f WHERE 1=1 ${clause}`)
          .all(...params) as Array<{ id: number }>;
        for (let i = 0; i < allowedRows.length; i++) {
          allowedFileIds.add(allowedRows[i].id);
        }
      }

      const { count, dim, chunkIds, fileIds, data } = slab;
      for (let i = 0; i < count; i++) {
        const fid = fileIds[i];
        if (allowedFileIds && !allowedFileIds.has(fid)) continue;
        const base = i * dim;
        let sim = 0;
        for (let d = 0; d < dim; d++) {
          sim += queryVec[d] * data[base + d];
        }
        const prev = bestMetaByFile.get(fid);
        if (!prev || sim > prev.score) {
          bestMetaByFile.set(fid, { chunk_id: chunkIds[i], score: sim });
        }
      }
    } else if (slab) {
      // Query vector dimension differs from cached model slab; score matching-dim rows directly.
      const rows = db
        .prepare(
          `SELECT c.id AS chunk_id, c.file_id, c.embedding
           FROM file_chunks c
           JOIN files f ON f.id = c.file_id
           WHERE c.embedding IS NOT NULL
             AND (c.embedding_model IS NULL OR c.embedding_model = ?)
             ${clause}`
        )
        .all(modelId, ...params) as Array<{ chunk_id: number; file_id: number; embedding: Buffer | null }>;
      for (const r of rows) {
        if (!r.embedding || (r.embedding.byteLength >>> 2) !== queryVec.length) continue;
        const sim = dotProduct(queryVec, decodeVector(r.embedding));
        const prev = bestMetaByFile.get(r.file_id);
        if (!prev || sim > prev.score) {
          bestMetaByFile.set(r.file_id, { chunk_id: r.chunk_id, score: sim });
        }
      }
    }

    // Stage 2: hydrate text & file metadata only for top-K vector winners and BM25 hits
    const topVecWinners = Array.from(bestMetaByFile.entries())
      .filter(([, meta]) => meta.score >= minVecScore)
      .sort((a, b) => b[1].score - a[1].score || a[0] - b[0])
      .slice(0, poolLimit);

    const hydrateChunkIds = new Set<number>();
    for (const [, meta] of topVecWinners) {
      hydrateChunkIds.add(meta.chunk_id);
    }
    for (const hit of bm25Hits) {
      const meta = bestMetaByFile.get(hit.id);
      if (meta) hydrateChunkIds.add(meta.chunk_id);
    }

    if (hydrateChunkIds.size > 0) {
      const idsArr = Array.from(hydrateChunkIds);
      const chunkRows = db
        .prepare(
          `SELECT
             c.id AS chunk_id, c.file_id, c.chunk_index, c.heading, c.heading_path,
             c.line_start, c.line_end, c.content AS chunk_content, c.est_tokens,
             c.embedding_model,
             f.path, f.title, f.project_id, f.storage_type, f.content_class,
             f.source_path, f.content_hash, f.gid, f.created_at, f.updated_at
           FROM file_chunks c
           JOIN files f ON f.id = c.file_id
           WHERE c.id IN (${idsArr.map(() => "?").join(",")})`
        )
        .all(...idsArr) as Array<Omit<ChunkRow, "embedding">>;

      for (const r of chunkRows) {
        const sim = bestMetaByFile.get(r.file_id)?.score;
        bestChunkByFile.set(r.file_id, {
          chunk_id: r.chunk_id,
          chunk_index: r.chunk_index,
          heading: r.heading,
          heading_path: r.heading_path,
          line_start: r.line_start,
          line_end: r.line_end,
          content: r.chunk_content,
          est_tokens: r.est_tokens,
          score: sim,
        });
        vectorHitRows.set(r.file_id, { ...r, embedding: null });
      }
    }
  }

  // Fill in lexically best-matching heading chunks for BM25 hits without a scored vector chunk
  const missingChunkIds = bm25Hits
    .map((h) => h.id)
    .filter((id) => !bestChunkByFile.has(id));
  if (missingChunkIds.length > 0) {
    const lexicalChunks = selectBestLexicalChunk(missingChunkIds, filters.query);
    for (const [fid, chunk] of lexicalChunks.entries()) {
      bestChunkByFile.set(fid, chunk);
    }
  }

  // Build ranked vector list above minVecScore
  const rankedVector = Array.from(bestChunkByFile.entries())
    .filter(([, chunk]) => (chunk.score ?? -Infinity) >= minVecScore)
    .sort((a, b) => (b[1].score ?? 0) - (a[1].score ?? 0))
    .slice(0, poolLimit);

  const bm25PosById = new Map<number, number>();
  const bm25ById = new Map<number, FileRecordWithRank>();
  bm25Hits.forEach((h, idx) => {
    bm25PosById.set(h.id, idx + 1);
    bm25ById.set(h.id, h);
  });

  const vecPosById = new Map<number, number>();
  rankedVector.forEach(([fileId], idx) => {
    vecPosById.set(fileId, idx + 1);
  });

  const allIds = new Set<number>([...bm25ById.keys(), ...vecPosById.keys()]);
  const k = filters.rrf_k ?? 60;
  const bm25W = filters.bm25_weight ?? 1;
  const vecW = filters.vector_weight ?? 1;

  const fused: HybridMatch[] = [];
  for (const fileId of allIds) {
    const bm25Pos = bm25PosById.get(fileId);
    const vecPos = vecPosById.get(fileId);
    const rrfBase =
      (bm25Pos !== undefined ? bm25W / (k + bm25Pos) : 0) +
      (vecPos !== undefined ? vecW / (k + vecPos) : 0);

    const bm25Hit = bm25ById.get(fileId);
    const vecRow = vectorHitRows.get(fileId);
    const bestChunk = bestChunkByFile.get(fileId);

    const baseFile: FileRecordWithRank = bm25Hit ?? {
      id: vecRow!.file_id,
      path: vecRow!.path,
      title: vecRow!.title,
      project_id: vecRow!.project_id,
      storage_type: vecRow!.storage_type,
      content_class: vecRow!.content_class,
      source_path: vecRow!.source_path,
      content_hash: vecRow!.content_hash,
      gid: vecRow!.gid,
      created_at: vecRow!.created_at,
      updated_at: vecRow!.updated_at,
      rank: -(bestChunk?.score ?? 0),
      match_excerpt: bestChunk ? makeExcerpt(bestChunk.content) : null,
      title_highlight: null,
    };

    const dictBoost =
      !filters.raw_bm25_order && baseFile.content_class === "dictionary" ? 0.005 : 0;

    const matchSource: HybridMatch["match_source"] =
      bm25Pos !== undefined && vecPos !== undefined
        ? "hybrid"
        : bm25Pos !== undefined
          ? "bm25"
          : "vector";

    fused.push({
      ...baseFile,
      rrf_score: rrfBase + dictBoost,
      ...(bestChunk?.score !== undefined ? { vector_score: bestChunk.score } : {}),
      match_source: matchSource,
      ...(bestChunk ? { best_chunk: bestChunk } : {}),
    });
  }

  fused.sort((a, b) => b.rrf_score - a.rrf_score || a.id - b.id);

  return {
    matches: fused.slice(0, limit),
    mode: queryVec ? "hybrid" : "bm25_fallback",
    embedded_chunks: embeddedChunks,
  };
}

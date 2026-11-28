import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getDatabase } from "../db/index.js";
import { EMBEDDING_MODEL_ID, type EmbedFn } from "../inference/embeddings.js";
import type { ContentClass } from "../types.js";
import {
  decodeVector,
  dotProduct,
  ensureChunksAndEmbeddings,
  getEmbeddingStats,
  type EmbeddingStats,
} from "./vectors.js";

export interface HygieneFileSummary {
  id: number;
  title: string;
  path: string;
  project_id: number | null;
  content_class: ContentClass | null;
}

export interface DuplicatePair {
  file_a: HygieneFileSummary;
  file_b: HygieneFileSummary;
  similarity: number;
  same_class: boolean;
}

export interface DictionaryOverlap {
  note: HygieneFileSummary;
  dictionary: HygieneFileSummary;
  similarity: number;
}

export interface StaleReference {
  file_id: number;
  file_title: string;
  file_path: string;
  line: number;
  referenced_path: string;
  project_id: number;
  project_name: string;
}

export interface HygieneOptions {
  project_id?: number | null;
  include_journal?: boolean;
  duplicate_threshold?: number;
  overlap_threshold?: number;
  limit?: number;
  backfill_embeddings?: boolean;
  embedFn?: EmbedFn;
  modelId?: string;
}

export interface HygieneReport {
  summary: {
    duplicates_count: number;
    dictionary_overlaps_count: number;
    stale_references_count: number;
  };
  embedding_stats: EmbeddingStats;
  duplicates: DuplicatePair[];
  dictionary_overlaps: DictionaryOverlap[];
  stale_references: StaleReference[];
}

const PATH_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|sql|json|yaml|yml|toml|md|sh|css|scss)$/i;

const BACKTICK_RE = /`([^`\n]+)`/g;
const MD_LINK_RE = /\[[^\]]*\]\(([^)\s]+)\)/g;
const IGNORED_TOP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  "__pycache__",
  "vendor",
]);
const MAX_STALE_SCAN = 2000;

function normalizeUnitArray(sum: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < sum.length; i++) normSq += sum[i] * sum[i];
  const norm = Math.sqrt(normSq);
  if (norm === 0) return sum;
  for (let i = 0; i < sum.length; i++) sum[i] /= norm;
  return sum;
}

function isJournalRow(r: { content_class: ContentClass | null; path: string; project_id: number | null }): boolean {
  if (r.content_class === "journal") return true;
  if (r.project_id !== null) return false;
  return /(?:^|\/)knowledge\/journal(?:\/|$)/i.test(r.path.replace(/\\/g, "/"));
}

function extractCandidatePaths(line: string): string[] {
  const candidates: string[] = [];
  for (const re of [BACKTICK_RE, MD_LINK_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      let raw = m[1].trim();
      if (!raw) continue;
      // Strip optional ?query, #anchor, or :line suffix
      raw = raw.replace(/[?#].*$/, "").replace(/:\d+(?::\d+)?$/, "");
      if (raw.startsWith("./")) raw = raw.slice(2);
      if (
        raw.includes("/") &&
        !raw.startsWith("/") &&
        !raw.startsWith("~") &&
        !raw.includes("://") &&
        !raw.includes("..") &&
        !/[\s*<>`${}]/.test(raw) &&
        PATH_EXT_RE.test(raw)
      ) {
        candidates.push(raw);
      }
    }
  }
  return candidates;
}

/**
 * Analyze the vault for:
 * 1. Near-duplicate files (cosine similarity >= duplicate_threshold)
 * 2. Note-vs-Dictionary overlaps (note overlapping an authoritative dictionary)
 * 3. Stale project-file references inside Knowledge Base documents
 */
export async function analyzeKnowledgeHygiene(
  opts: HygieneOptions = {}
): Promise<HygieneReport> {
  const db = getDatabase();
  const modelId = opts.modelId ?? EMBEDDING_MODEL_ID;
  const dupThreshold = opts.duplicate_threshold ?? 0.86;
  const overlapThreshold = opts.overlap_threshold ?? 0.78;
  const limit = Math.max(1, Math.min(opts.limit ?? 30, 200));

  if (opts.backfill_embeddings) {
    await ensureChunksAndEmbeddings({
      embedFn: opts.embedFn,
      modelId,
      maxEmbed: 300,
    });
  }

  const embeddingStats = getEmbeddingStats(modelId);

  // 1. Load files in scope
  let fileSql = "SELECT id, title, path, project_id, content_class, content FROM files WHERE 1=1";
  const fileParams: any[] = [];
  if (opts.project_id !== undefined) {
    if (opts.project_id === null) {
      fileSql += " AND project_id IS NULL";
    } else {
      fileSql += " AND project_id = ?";
      fileParams.push(opts.project_id);
    }
  }
  fileSql += " ORDER BY updated_at DESC, id DESC";

  const rawFiles = db.prepare(fileSql).all(...fileParams) as Array<{
    id: number;
    title: string;
    path: string;
    project_id: number | null;
    content_class: ContentClass | null;
    content: string | null;
  }>;

  const files = opts.include_journal ? rawFiles : rawFiles.filter((f) => !isJournalRow(f));
  const fileById = new Map(files.map((f) => [f.id, f]));

  // 2. Compute file-level mean embeddings from embedded chunks
  const duplicates: DuplicatePair[] = [];
  const dictionaryOverlaps: DictionaryOverlap[] = [];

  if (files.length > 1) {
    const chunkRows = db
      .prepare(
        `SELECT file_id, embedding
         FROM file_chunks
         WHERE embedding IS NOT NULL
           AND (embedding_model IS NULL OR embedding_model = ?)`
      )
      .all(modelId) as Array<{ file_id: number; embedding: Buffer }>;

    const accumByFile = new Map<number, Float32Array>();
    for (const c of chunkRows) {
      if (!fileById.has(c.file_id)) continue;
      const vec = decodeVector(c.embedding);
      if (vec.length === 0) continue;
      let acc = accumByFile.get(c.file_id);
      if (!acc) {
        acc = new Float32Array(vec.length);
        accumByFile.set(c.file_id, acc);
      }
      if (acc.length !== vec.length) continue;
      for (let i = 0; i < vec.length; i++) acc[i] += vec[i];
    }

    const embeddedFiles: Array<{ file: HygieneFileSummary; vec: Float32Array }> = [];
    for (const [fid, acc] of accumByFile.entries()) {
      const f = fileById.get(fid)!;
      embeddedFiles.push({
        file: {
          id: f.id,
          title: f.title,
          path: f.path,
          project_id: f.project_id,
          content_class: f.content_class,
        },
        vec: normalizeUnitArray(acc),
      });
    }

    for (let i = 0; i < embeddedFiles.length; i++) {
      const a = embeddedFiles[i];
      for (let j = i + 1; j < embeddedFiles.length; j++) {
        const b = embeddedFiles[j];
        if (a.vec.length !== b.vec.length) continue;
        const sim = dotProduct(a.vec, b.vec);

        if (sim >= dupThreshold) {
          duplicates.push({
            file_a: a.file,
            file_b: b.file,
            similarity: Number(sim.toFixed(4)),
            same_class: a.file.content_class === b.file.content_class,
          });
        }

        if (sim >= overlapThreshold) {
          if (a.file.content_class === "note" && b.file.content_class === "dictionary") {
            dictionaryOverlaps.push({
              note: a.file,
              dictionary: b.file,
              similarity: Number(sim.toFixed(4)),
            });
          } else if (b.file.content_class === "note" && a.file.content_class === "dictionary") {
            dictionaryOverlaps.push({
              note: b.file,
              dictionary: a.file,
              similarity: Number(sim.toFixed(4)),
            });
          }
        }
      }
    }

    duplicates.sort((x, y) => y.similarity - x.similarity);
    dictionaryOverlaps.sort((x, y) => y.similarity - x.similarity);
  }

  // 3. Stale project-file references inside KB docs
  const staleReferences: StaleReference[] = [];
  const projects = db
    .prepare("SELECT id, name, path FROM projects WHERE path IS NOT NULL")
    .all() as Array<{ id: number; name: string; path: string }>;

  const liveProjects = projects
    .filter((p) => existsSync(p.path))
    .map((p) => {
      const topDirs = new Set<string>();
      try {
        for (const ent of readdirSync(p.path, { withFileTypes: true })) {
          if (ent.isDirectory() && !ent.name.startsWith(".") && !IGNORED_TOP_DIRS.has(ent.name)) {
            topDirs.add(ent.name);
          }
        }
      } catch {}
      return { ...p, topDirs };
    });

  if (liveProjects.length > 0) {
    const kbFiles = files.filter((f) => f.project_id === null);
    const seenRef = new Set<string>();

    for (const kf of kbFiles) {
      let body = kf.content;
      if (body == null) {
        const fts = db
          .prepare("SELECT content FROM fts_index WHERE rowid = ?")
          .get(kf.id) as { content: string | null } | undefined;
        body = fts?.content ?? null;
      }
      if (body == null && existsSync(kf.path)) {
        try {
          body = readFileSync(kf.path, "utf8");
        } catch {
          body = null;
        }
      }
      if (!body) continue;

      const lines = body.replace(/\r\n/g, "\n").split("\n");
      let inFence = false;

      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        if (/^\s*(```|~~~)/.test(line)) {
          inFence = !inFence;
          continue;
        }
        if (inFence) continue;

        const candidates = extractCandidatePaths(line);
        for (const rel of candidates) {
          const topSeg = rel.split("/")[0];
          const matchingProjects = liveProjects.filter((p) => p.topDirs.has(topSeg));
          if (matchingProjects.length === 0) continue;

          const existsAnywhere = matchingProjects.some((p) => existsSync(join(p.path, rel)));
          if (!existsAnywhere) {
            const key = `${kf.id}:${rel}`;
            if (seenRef.has(key)) continue;
            seenRef.add(key);
            staleReferences.push({
              file_id: kf.id,
              file_title: kf.title,
              file_path: kf.path,
              line: idx + 1,
              referenced_path: rel,
              project_id: matchingProjects[0].id,
              project_name: matchingProjects[0].name,
            });
            if (staleReferences.length >= MAX_STALE_SCAN) break;
          }
        }
        if (staleReferences.length >= MAX_STALE_SCAN) break;
      }
      if (staleReferences.length >= MAX_STALE_SCAN) break;
    }
  }

  return {
    summary: {
      duplicates_count: duplicates.length,
      dictionary_overlaps_count: dictionaryOverlaps.length,
      stale_references_count: staleReferences.length,
    },
    embedding_stats: embeddingStats,
    duplicates: duplicates.slice(0, limit),
    dictionary_overlaps: dictionaryOverlaps.slice(0, limit),
    stale_references: staleReferences.slice(0, limit),
  };
}

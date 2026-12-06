import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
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
import {
  getDismissedKeySet,
  hygieneDuplicateKey,
  hygieneOverlapKey,
  hygieneStaleKey,
} from "./hygiene-actions.js";

export interface HygieneFileSummary {
  id: number;
  title: string;
  path: string;
  project_id: number | null;
  content_class: ContentClass | null;
}

export interface CheckedProjectInfo {
  id: number;
  name: string;
  branch: string | null;
}

export interface DuplicatePair {
  item_key: string;
  file_a: HygieneFileSummary;
  file_b: HygieneFileSummary;
  similarity: number;
  same_class: boolean;
  dismissed?: boolean;
}

export interface DictionaryOverlap {
  item_key: string;
  note: HygieneFileSummary;
  dictionary: HygieneFileSummary;
  similarity: number;
  dismissed?: boolean;
}

export interface StaleReference {
  item_key: string;
  file_id: number;
  file_title: string;
  file_path: string;
  line: number;
  line_context: string;
  referenced_path: string;
  project_id: number;
  project_name: string;
  project_branch?: string | null;
  suggestions: string[];
  dismissed?: boolean;
}

export interface HygieneOptions {
  project_id?: number | null;
  include_journal?: boolean;
  include_dismissed?: boolean;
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
    dismissed_count: number;
  };
  embedding_stats: EmbeddingStats;
  checked_projects?: CheckedProjectInfo[];
  stale_references_disclaimer?: string;
  duplicates: DuplicatePair[];
  dictionary_overlaps: DictionaryOverlap[];
  stale_references: StaleReference[];
}

const STALE_REFERENCES_DISCLAIMER =
  "Stale references are checked against each project's currently checked-out working tree / active git branch, which may diverge from main or other branches.";

function readGitBranch(projectRoot: string): string | null {
  try {
    const dotGit = join(projectRoot, ".git");
    if (!existsSync(dotGit)) return null;
    let gitDir = dotGit;
    if (statSync(dotGit).isFile()) {
      const ptr = readFileSync(dotGit, "utf8");
      const m = /^gitdir:\s*(.+)$/im.exec(ptr);
      if (!m) return null;
      gitDir = resolve(projectRoot, m[1].trim());
    }
    const headPath = join(gitDir, "HEAD");
    if (!existsSync(headPath)) return null;
    const head = readFileSync(headPath, "utf8").trim();
    if (head.startsWith("ref: refs/heads/")) {
      return head.slice("ref: refs/heads/".length).trim() || null;
    }
    if (/^[0-9a-f]{7,40}$/i.test(head)) {
      return `detached@${head.slice(0, 7)}`;
    }
    return null;
  } catch {
    return null;
  }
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

const MAX_WALK_FILES = 4000;
const MAX_WALK_DEPTH = 8;

interface IndexedProjectFile {
  rel: string;
  base: string;
  baseLower: string;
  extLower: string;
  stemLower: string;
  tokens: string[];
}

function listProjectRelativeFiles(projectRoot: string): IndexedProjectFile[] {
  const out: IndexedProjectFile[] = [];
  const stack: Array<{ abs: string; rel: string; depth: number }> = [
    { abs: projectRoot, rel: "", depth: 0 },
  ];

  while (stack.length > 0 && out.length < MAX_WALK_FILES) {
    const cur = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(cur.abs, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      if (ent.isDirectory() && IGNORED_TOP_DIRS.has(ent.name)) continue;
      const relPath = cur.rel ? `${cur.rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (cur.depth < MAX_WALK_DEPTH) {
          stack.push({ abs: join(cur.abs, ent.name), rel: relPath, depth: cur.depth + 1 });
        }
      } else if (ent.isFile()) {
        const base = ent.name;
        const baseLower = base.toLowerCase();
        const extLower = extname(base).toLowerCase();
        const stemLower = baseLower.slice(0, extLower ? -extLower.length : undefined);
        out.push({
          rel: relPath,
          base,
          baseLower,
          extLower,
          stemLower,
          tokens: pathTokens(relPath),
        });
        if (out.length >= MAX_WALK_FILES) break;
      }
    }
  }
  return out;
}

function pathTokens(rel: string): string[] {
  const withoutExt = rel.replace(/\.[^/.]+$/, "");
  return Array.from(
    new Set(
      withoutExt
        .toLowerCase()
        .split(/[/\\._-]+/)
        .filter((t) => t.length >= 2)
    )
  );
}

function suggestReplacementPaths(
  projectPaths: string[],
  missingRel: string,
  cache: Map<string, IndexedProjectFile[]>
): string[] {
  const missingBase = basename(missingRel);
  const missingBaseLower = missingBase.toLowerCase();
  const missingExtLower = extname(missingRel).toLowerCase();
  const missingStemLower = missingBaseLower.slice(
    0,
    missingExtLower ? -missingExtLower.length : undefined
  );
  const missingTokens = pathTokens(missingRel);
  const missingTokenSet = new Set(missingTokens);

  const scored = new Map<string, number>();

  for (const pPath of projectPaths) {
    let filesList = cache.get(pPath);
    if (!filesList) {
      filesList = listProjectRelativeFiles(pPath);
      cache.set(pPath, filesList);
    }

    for (const cand of filesList) {
      if (cand.rel === missingRel) continue;

      let score = 0;
      if (cand.base === missingBase) {
        score += 100;
      } else if (
        cand.baseLower === missingBaseLower ||
        (missingStemLower.length >= 2 && cand.stemLower === missingStemLower)
      ) {
        score += 65;
      }

      if (missingTokens.length > 0) {
        let shared = 0;
        for (const t of cand.tokens) {
          if (missingTokenSet.has(t)) shared++;
        }
        if (shared > 0) {
          const unionSize = missingTokenSet.size + cand.tokens.length - shared;
          const jaccard = unionSize > 0 ? shared / unionSize : 0;
          score += jaccard * 40 + shared * 8;
        }
      }

      if (cand.extLower && cand.extLower === missingExtLower) {
        score += 10;
      }

      if (score >= 60) {
        const prev = scored.get(cand.rel) ?? 0;
        if (score > prev) scored.set(cand.rel, score);
      }
    }
  }

  return Array.from(scored.entries())
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([p]) => p);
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
  const dismissedSet = getDismissedKeySet();
  let dismissedCount = 0;

  // 1. Load Knowledge Base files only (physical project files belong to repositories and are not hygiene targets)
  const fileSql = `
    SELECT f.id, f.title, f.path, f.project_id, f.content_class, COALESCE(f.content, fts.content) AS content
    FROM files f
    LEFT JOIN fts_index fts ON fts.rowid = f.id
    WHERE f.project_id IS NULL
    ORDER BY f.updated_at DESC, f.id DESC
  `;

  const rawFiles = db.prepare(fileSql).all() as Array<{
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
          const dupKey = hygieneDuplicateKey(a.file.id, b.file.id);
          const isDismissed = dismissedSet.has(`duplicate:${dupKey}`);
          if (isDismissed) dismissedCount++;
          if (!isDismissed || opts.include_dismissed) {
            duplicates.push({
              item_key: dupKey,
              file_a: a.file,
              file_b: b.file,
              similarity: Number(sim.toFixed(4)),
              same_class: a.file.content_class === b.file.content_class,
              ...(isDismissed ? { dismissed: true } : {}),
            });
          }
        }

        if (sim >= overlapThreshold) {
          let noteSummary: HygieneFileSummary | null = null;
          let dictSummary: HygieneFileSummary | null = null;
          if (a.file.content_class === "note" && b.file.content_class === "dictionary") {
            noteSummary = a.file;
            dictSummary = b.file;
          } else if (b.file.content_class === "note" && a.file.content_class === "dictionary") {
            noteSummary = b.file;
            dictSummary = a.file;
          }
          if (noteSummary && dictSummary) {
            const ovKey = hygieneOverlapKey(noteSummary.id, dictSummary.id);
            const isDismissed = dismissedSet.has(`overlap:${ovKey}`);
            if (isDismissed) dismissedCount++;
            if (!isDismissed || opts.include_dismissed) {
              dictionaryOverlaps.push({
                item_key: ovKey,
                note: noteSummary,
                dictionary: dictSummary,
                similarity: Number(sim.toFixed(4)),
                ...(isDismissed ? { dismissed: true } : {}),
              });
            }
          }
        }
      }
    }

    duplicates.sort((x, y) => y.similarity - x.similarity);
    dictionaryOverlaps.sort((x, y) => y.similarity - x.similarity);
  }

  // 3. Stale project-file references inside KB docs
  const staleReferences: StaleReference[] = [];
  const projects = (
    typeof opts.project_id === "number"
      ? db
          .prepare("SELECT id, name, path FROM projects WHERE path IS NOT NULL AND id = ?")
          .all(opts.project_id)
      : db.prepare("SELECT id, name, path FROM projects WHERE path IS NOT NULL").all()
  ) as Array<{ id: number; name: string; path: string }>;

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
      return { ...p, topDirs, branch: readGitBranch(p.path) };
    });

  if (liveProjects.length > 0) {
    const kbFiles = files.filter((f) => f.project_id === null);
    const seenRef = new Set<string>();
    const projectFilesCache = new Map<string, IndexedProjectFile[]>();

    for (const kf of kbFiles) {
      let body = kf.content;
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
            const key = hygieneStaleKey(kf.id, rel);
            if (seenRef.has(key)) continue;
            seenRef.add(key);

            const isDismissed = dismissedSet.has(`stale:${key}`);
            if (isDismissed) dismissedCount++;
            if (isDismissed && !opts.include_dismissed) continue;

            const suggestions = suggestReplacementPaths(
              matchingProjects.map((p) => p.path),
              rel,
              projectFilesCache
            );

            staleReferences.push({
              item_key: key,
              file_id: kf.id,
              file_title: kf.title,
              file_path: kf.path,
              line: idx + 1,
              line_context: line.trim().slice(0, 240),
              referenced_path: rel,
              project_id: matchingProjects[0].id,
              project_name: matchingProjects[0].name,
              ...(matchingProjects[0].branch ? { project_branch: matchingProjects[0].branch } : {}),
              suggestions,
              ...(isDismissed ? { dismissed: true } : {}),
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
      dismissed_count: dismissedCount,
    },
    embedding_stats: embeddingStats,
    checked_projects: liveProjects.map((p) => ({
      id: p.id,
      name: p.name,
      branch: p.branch,
    })),
    stale_references_disclaimer: STALE_REFERENCES_DISCLAIMER,
    duplicates: duplicates.slice(0, limit),
    dictionary_overlaps: dictionaryOverlaps.slice(0, limit),
    stale_references: staleReferences.slice(0, limit),
  };
}

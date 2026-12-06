import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import {
  decodeVector,
  dotProduct,
  EMBEDDING_MODEL_ID,
  getDatabase,
  getTagsForFiles,
  type FileRecord,
} from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { isJournalFile } from "@/lib/kb-layout";
import { getFilesFingerprint, graphCache } from "@/lib/route-cache";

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

const TFIDF_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "are",
  "was",
  "were",
  "will",
  "have",
  "has",
  "had",
  "not",
  "but",
  "you",
  "your",
  "can",
  "all",
  "any",
  "how",
  "why",
  "when",
  "where",
  "who",
  "which",
  "what",
  "into",
  "about",
  "more",
  "other",
  "some",
  "such",
  "than",
  "then",
  "them",
  "they",
  "their",
  "there",
  "these",
  "those",
  "its",
  "also",
  "only",
  "each",
  "over",
  "under",
  "after",
  "before",
  "between",
  "should",
  "would",
  "could",
  "must",
  "may",
  "might",
  "here",
  "been",
  "being",
  "does",
  "did",
  "doing",
  "done",
  "make",
  "made",
  "need",
  "needs",
  "just",
  "like",
  "very",
  "well",
  "both",
  "same",
  "new",
  "now",
  "way",
  "set",
  "get",
  "run",
  "see",
  "use",
  "used",
  "using",
  "note",
  "notes",
  "file",
  "files",
  "doc",
  "docs",
  "http",
  "https",
  "true",
  "false",
  "null",
  "undefined",
  "const",
  "let",
  "var",
  "return",
  "import",
  "export",
  "function",
  "default",
  "type",
  "interface",
  "class",
  "async",
  "await",
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildWholeTermRegex(needleLower: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(needleLower)}(?![\\p{L}\\p{N}])`, "u");
}

function stripCodeFences(md: string): string {
  return md.replace(/```[\s\S]*?```/g, " ");
}

function tokenizeForTfIdf(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g);
  if (!matches) return [];
  const tokens: string[] = [];
  for (const tok of matches) {
    if (TFIDF_STOPWORDS.has(tok) || GENERIC_BACKLINK_TERMS.has(tok)) continue;
    tokens.push(tok);
  }
  return tokens;
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = req.nextUrl;
  const includeJournal =
    searchParams.get("include_journal") === "1" || searchParams.get("include_journal") === "true";
  const projectParam = searchParams.get("project_id");
  const forceRefresh = searchParams.get("refresh") === "1";

  const db = getDatabase();
  const cacheKey = `${projectParam ?? "all"}|${includeJournal ? 1 : 0}|${getFilesFingerprint(db)}`;
  if (!forceRefresh) {
    const cached = graphCache.get(cacheKey);
    if (cached !== undefined) {
      return NextResponse.json(cached);
    }
  }
  let sql =
    "SELECT id, title, path, project_id, storage_type, content_class, updated_at, content FROM files WHERE 1=1";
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
    Pick<FileRecord, "id" | "title" | "path" | "project_id" | "storage_type" | "content_class" | "updated_at"> & {
      content: string | null;
    }
  >;

  const filtered = includeJournal ? rows : rows.filter((r) => !isJournalFile(r));
  const tagsMap = getTagsForFiles(filtered.map((r) => r.id));

  const allTags = new Set<string>();
  const rawContentById = new Map<number, string>();
  const nodes = filtered.map((r) => {
    const tags = tagsMap.get(r.id) ?? [];
    for (const t of tags) allTags.add(t);
    if (typeof r.content === "string" && r.content.length > 0) {
      rawContentById.set(r.id, r.content);
    }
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

  type GraphNodeSummary = (typeof nodes)[number];

  // Fill remaining content (e.g. disk reference files) from fts_index
  const missingContentIds = nodes.map((n) => n.id).filter((id) => !rawContentById.has(id));
  if (missingContentIds.length > 0) {
    const missingPlaceholders = missingContentIds.map(() => "?").join(",");
    const ftsRows = db
      .prepare(`SELECT rowid AS id, content FROM fts_index WHERE rowid IN (${missingPlaceholders})`)
      .all(...missingContentIds) as Array<{ id: number; content: string | null }>;
    for (const r of ftsRows) {
      if (r.content) rawContentById.set(r.id, r.content);
    }
  }

  const lowerContentById = new Map<number, string>();
  for (const [id, text] of rawContentById.entries()) {
    lowerContentById.set(id, text.toLowerCase());
  }

  type Edge = {
    source: number;
    target: number;
    kind: "link" | "tag" | "semantic";
    weight: number;
    sharedTags?: string[];
    similarity?: number;
    method?: "embedding" | "tfidf";
  };
  const edges: Edge[] = [];
  const linkSeen = new Set<string>();
  const sourceOutCounts = new Map<number, number>();

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const nodeMeta = nodes.map((n) => {
    const normPath = n.path.replace(/\\/g, "/").toLowerCase();
    const base = normPath.split("/").pop() ?? "";
    const stem = base.replace(/\.[^./]+$/, "");
    const titleLower = n.title.trim().toLowerCase();
    return { node: n, normPath, base, stem, titleLower };
  });

  const pickUnique = (
    candidates: typeof nodeMeta,
    sourceNode: GraphNodeSummary
  ): GraphNodeSummary | null => {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0].node;
    const sameProject = candidates.filter((m) => m.node.project_id === sourceNode.project_id);
    if (sameProject.length === 1) return sameProject[0].node;
    return null;
  };

  const resolveRef = (rawRef: string, sourceNode: GraphNodeSummary): GraphNodeSummary | null => {
    const trimmed = rawRef.trim();
    if (!trimmed) return null;
    const lowerRaw = trimmed.toLowerCase();
    if (
      lowerRaw.startsWith("http://") ||
      lowerRaw.startsWith("https://") ||
      lowerRaw.startsWith("mailto:") ||
      lowerRaw.startsWith("data:")
    ) {
      return null;
    }

    let ref = trimmed.split("#")[0].split("?")[0].replace(/\\/g, "/");
    try {
      ref = decodeURIComponent(ref);
    } catch {
      // keep raw ref if malformed percent encoding
    }
    ref = ref.replace(/^(?:\.\/)+/, "").replace(/^\/+/, "").toLowerCase().trim();
    if (!ref) return null;

    // Priority 1: Exact path suffix match
    const pathMatches = nodeMeta.filter(
      (m) =>
        m.node.id !== sourceNode.id &&
        (m.normPath === ref || m.normPath.endsWith("/" + ref) || m.normPath.endsWith("/" + ref + ".md"))
    );
    const p1 = pickUnique(pathMatches, sourceNode);
    if (p1) return p1;
    if (pathMatches.length > 0) return null;

    // Priority 2: Exact title match (excluding generic terms)
    const titleMatches = nodeMeta.filter(
      (m) => m.node.id !== sourceNode.id && m.titleLower === ref && !GENERIC_BACKLINK_TERMS.has(m.titleLower)
    );
    const p2 = pickUnique(titleMatches, sourceNode);
    if (p2) return p2;
    if (titleMatches.length > 0) return null;

    // Priority 3: Exact basename or stem match (excluding generic terms)
    const nameMatches = nodeMeta.filter(
      (m) =>
        m.node.id !== sourceNode.id &&
        (m.base === ref || m.stem === ref) &&
        !GENERIC_BACKLINK_TERMS.has(m.base) &&
        !GENERIC_BACKLINK_TERMS.has(m.stem)
    );
    return pickUnique(nameMatches, sourceNode);
  };

  const addLinkEdge = (sourceId: number, targetId: number, maxOut = 8): boolean => {
    if (sourceId === targetId) return false;
    if ((sourceOutCounts.get(sourceId) ?? 0) >= maxOut) return false;
    const a = Math.min(sourceId, targetId);
    const b = Math.max(sourceId, targetId);
    const key = `${a}-${b}`;
    if (linkSeen.has(key)) return false;
    linkSeen.add(key);
    edges.push({ source: sourceId, target: targetId, kind: "link", weight: 2 });
    sourceOutCounts.set(sourceId, (sourceOutCounts.get(sourceId) ?? 0) + 1);
    return true;
  };

  // Pass 1A: Explicit syntax references (cross-scope KB <-> Project allowed)
  for (const source of nodes) {
    const raw = rawContentById.get(source.id);
    if (!raw) continue;
    const clean = stripCodeFences(raw);

    for (const m of clean.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
      const target = resolveRef(m[1], source);
      if (target) addLinkEdge(source.id, target.id, 8);
    }

    for (const m of clean.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
      const target = resolveRef(m[1], source);
      if (target) addLinkEdge(source.id, target.id, 8);
    }

    for (const m of clean.matchAll(/(?:(?:file|doc|note|ref)\s*#|file_id\s*[:=]\s*)(\d{1,7})\b/gi)) {
      const targetId = Number(m[1]);
      if (nodeById.has(targetId)) addLinkEdge(source.id, targetId, 8);
    }

    for (const m of clean.matchAll(/(?:^|[\s(\[])#(\d{1,7})(?=[\s.,;:)\]]|$)/gm)) {
      const targetId = Number(m[1]);
      if (nodeById.has(targetId)) addLinkEdge(source.id, targetId, 8);
    }

    for (const m of clean.matchAll(/`([a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)+)`/g)) {
      const target = resolveRef(m[1], source);
      if (target) addLinkEdge(source.id, target.id, 8);
    }
  }

  // Pass 1B: Whole-term title / stem backlinks (pre-compile probe regexes once per target)
  for (const target of nodes) {
    const titleTerm = target.title.trim().toLowerCase();
    const base = target.path.split(/[\\/]/).pop() ?? "";
    const stemTerm = base.replace(/\.[^./]+$/, "").trim().toLowerCase();
    const probes: Array<{ term: string; re: RegExp }> = [];
    if (titleTerm.length >= 4 && !GENERIC_BACKLINK_TERMS.has(titleTerm)) {
      probes.push({ term: titleTerm, re: buildWholeTermRegex(titleTerm) });
    }
    if (
      stemTerm.length >= 4 &&
      stemTerm !== titleTerm &&
      !GENERIC_BACKLINK_TERMS.has(stemTerm)
    ) {
      probes.push({ term: stemTerm, re: buildWholeTermRegex(stemTerm) });
    }
    if (probes.length === 0) continue;

    let count = 0;
    for (const candidate of nodes) {
      if (candidate.id === target.id || candidate.project_id !== target.project_id) continue;
      if ((sourceOutCounts.get(candidate.id) ?? 0) >= 6) continue;
      const body = lowerContentById.get(candidate.id);
      if (!body) continue;
      if (!probes.some((p) => body.includes(p.term) && p.re.test(body))) continue;

      addLinkEdge(candidate.id, target.id, 6);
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

  // 3. Semantic similarity edges (3A: stored embeddings, 3B: TF-IDF lexical fallback)
  const semanticSeen = new Set<string>();
  const embedVecById = new Map<number, Float32Array>();

  if (nodes.length >= 2) {
    try {
      const placeholders = nodes.map(() => "?").join(",");
      const chunkRows = db
        .prepare(
          `SELECT file_id, embedding
           FROM file_chunks
           WHERE file_id IN (${placeholders})
             AND embedding IS NOT NULL
             AND (embedding_model = ? OR embedding_model IS NULL)`
        )
        .all(...nodes.map((n) => n.id), EMBEDDING_MODEL_ID) as Array<{ file_id: number; embedding: Buffer }>;

      const accumByFile = new Map<number, { sum: Float64Array; count: number }>();
      for (const row of chunkRows) {
        const vec = decodeVector(row.embedding);
        if (vec.length === 0) continue;
        let entry = accumByFile.get(row.file_id);
        if (!entry) {
          entry = { sum: new Float64Array(vec.length), count: 0 };
          accumByFile.set(row.file_id, entry);
        }
        if (entry.sum.length !== vec.length) continue;
        for (let i = 0; i < vec.length; i++) {
          entry.sum[i] += vec[i];
        }
        entry.count += 1;
      }

      for (const [fileId, entry] of accumByFile.entries()) {
        if (entry.count === 0) continue;
        const mean = new Float32Array(entry.sum.length);
        let normSq = 0;
        for (let i = 0; i < entry.sum.length; i++) {
          const val = entry.sum[i] / entry.count;
          mean[i] = val;
          normSq += val * val;
        }
        const norm = Math.sqrt(normSq);
        if (norm > 0) {
          for (let i = 0; i < mean.length; i++) {
            mean[i] /= norm;
          }
          embedVecById.set(fileId, mean);
        }
      }
    } catch {
      // file_chunks table may not exist in older fixtures; fall back to TF-IDF
    }

    // Pass 3A: Symmetric embedding cosine similarity (>= 0.55, top 2 per embedded node)
    const embeddedNodes = nodes.filter((n) => embedVecById.has(n.id));
    const embeddedNeighbors = new Map<number, Array<{ target: number; sim: number }>>();
    for (let i = 0; i < embeddedNodes.length; i++) {
      const a = embeddedNodes[i];
      const vecA = embedVecById.get(a.id)!;
      for (let j = i + 1; j < embeddedNodes.length; j++) {
        const b = embeddedNodes[j];
        const pairKey = `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
        if (linkSeen.has(pairKey)) continue;
        const vecB = embedVecById.get(b.id)!;
        if (vecA.length !== vecB.length) continue;
        const sim = dotProduct(vecA, vecB);
        if (sim >= 0.55) {
          let listA = embeddedNeighbors.get(a.id);
          if (!listA) { listA = []; embeddedNeighbors.set(a.id, listA); }
          listA.push({ target: b.id, sim });

          let listB = embeddedNeighbors.get(b.id);
          if (!listB) { listB = []; embeddedNeighbors.set(b.id, listB); }
          listB.push({ target: a.id, sim });
        }
      }
    }
    for (const a of embeddedNodes) {
      const neighbors = embeddedNeighbors.get(a.id);
      if (!neighbors || neighbors.length === 0) continue;
      neighbors.sort((x, y) => y.sim - x.sim || x.target - y.target);
      for (const nbr of neighbors.slice(0, 2)) {
        const pairKey = `${Math.min(a.id, nbr.target)}-${Math.max(a.id, nbr.target)}`;
        if (semanticSeen.has(pairKey)) continue;
        semanticSeen.add(pairKey);
        const rounded = Number(nbr.sim.toFixed(3));
        edges.push({
          source: a.id,
          target: nbr.target,
          kind: "semantic",
          weight: rounded,
          similarity: rounded,
          method: "embedding",
        });
      }
    }

    // Pass 3B: TF-IDF lexical fallback (skipped when every node already has embeddings)
    if (embedVecById.size < nodes.length) {
      const tokenCountsById = new Map<number, Map<string, number>>();
      const docFreq = new Map<string, number>();

      for (const n of nodes) {
        const raw = rawContentById.get(n.id) ?? "";
        const text = stripCodeFences(`${n.title} ${n.title} ${raw}`);
        const tokens = tokenizeForTfIdf(text);
        const counts = new Map<string, number>();
        for (const tok of tokens) {
          counts.set(tok, (counts.get(tok) ?? 0) + 1);
        }
        if (counts.size >= 2) {
          tokenCountsById.set(n.id, counts);
          for (const term of counts.keys()) {
            docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
          }
        }
      }

      const totalDocs = nodes.length;
      const tfidfById = new Map<number, Map<string, number>>();
      for (const [id, counts] of tokenCountsById.entries()) {
        const vec = new Map<string, number>();
        let normSq = 0;
        for (const [term, count] of counts.entries()) {
          const tf = 1 + Math.log(count);
          const df = docFreq.get(term) ?? 1;
          const idf = Math.log((totalDocs + 1) / (df + 1)) + 1;
          const w = tf * idf;
          vec.set(term, w);
          normSq += w * w;
        }
        const norm = Math.sqrt(normSq);
        if (norm > 0) {
          for (const [term, w] of vec.entries()) {
            vec.set(term, w / norm);
          }
          tfidfById.set(id, vec);
        }
      }

      for (const a of nodes) {
        if (embedVecById.has(a.id)) continue;
        const vecA = tfidfById.get(a.id);
        if (!vecA) continue;
        const neighbors: Array<{ target: number; sim: number }> = [];
        for (const b of nodes) {
          if (a.id === b.id) continue;
          const pairKey = `${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
          if (linkSeen.has(pairKey)) continue;
          const vecB = tfidfById.get(b.id);
          if (!vecB) continue;

          let sim = 0;
          let sharedCount = 0;
          for (const [term, wa] of vecA.entries()) {
            const wb = vecB.get(term);
            if (wb !== undefined) {
              sim += wa * wb;
              sharedCount += 1;
            }
          }
          if (sim >= 0.22 && sharedCount >= 2) {
            neighbors.push({ target: b.id, sim });
          }
        }
        neighbors.sort((x, y) => y.sim - x.sim || x.target - y.target);
        for (const nbr of neighbors.slice(0, 2)) {
          const pairKey = `${Math.min(a.id, nbr.target)}-${Math.max(a.id, nbr.target)}`;
          if (semanticSeen.has(pairKey)) continue;
          semanticSeen.add(pairKey);
          const rounded = Number(nbr.sim.toFixed(3));
          edges.push({
            source: a.id,
            target: nbr.target,
            kind: "semantic",
            weight: rounded,
            similarity: rounded,
            method: "tfidf",
          });
        }
      }
    }
  }

  const projects = db
    .prepare("SELECT id, name FROM projects ORDER BY name ASC")
    .all() as Array<{ id: number; name: string }>;

  const payload = {
    nodes,
    edges,
    tags: Array.from(allTags).sort(),
    projects,
  };
  graphCache.set(cacheKey, payload);
  return NextResponse.json(payload);
}

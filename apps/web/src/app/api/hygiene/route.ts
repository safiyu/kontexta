import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { analyzeKnowledgeHygiene, ensureChunksAndEmbeddings, getDatabase, getEmbeddingStats } from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { getHygieneFingerprint, hygieneCache, invalidateHygieneCache } from "@/lib/route-cache";

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = req.nextUrl;
  const includeJournal =
    searchParams.get("include_journal") === "1" || searchParams.get("include_journal") === "true";
  const includeDismissed =
    searchParams.get("include_dismissed") === "1" || searchParams.get("include_dismissed") === "true";
  const projectParam = searchParams.get("project_id");
  const dupParam = Number(searchParams.get("duplicate_threshold"));
  const overlapParam = Number(searchParams.get("overlap_threshold"));
  const forceRefresh = searchParams.get("refresh") === "1";

  let project_id: number | null | undefined = undefined;
  if (projectParam === "kb") project_id = null;
  else if (projectParam !== null && /^\d+$/.test(projectParam)) project_id = Number(projectParam);

  const db = getDatabase();
  const cacheKey = `${projectParam ?? "all"}|${includeJournal ? 1 : 0}|${includeDismissed ? 1 : 0}|${Number.isFinite(dupParam) ? dupParam : ""}|${Number.isFinite(overlapParam) ? overlapParam : ""}|${getHygieneFingerprint(db)}`;
  if (!forceRefresh) {
    const cached = hygieneCache.get(cacheKey);
    if (cached !== undefined) {
      return NextResponse.json(cached);
    }
  }

  const report = await analyzeKnowledgeHygiene({
    project_id,
    include_journal: includeJournal,
    include_dismissed: includeDismissed,
    ...(Number.isFinite(dupParam) && dupParam > 0 && dupParam <= 1 ? { duplicate_threshold: dupParam } : {}),
    ...(Number.isFinite(overlapParam) && overlapParam > 0 && overlapParam <= 1 ? { overlap_threshold: overlapParam } : {}),
  });

  hygieneCache.set(cacheKey, report);
  return NextResponse.json(report);
}

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const startedAt = Date.now();
  const res = await ensureChunksAndEmbeddings({ maxEmbed: 500 });
  const embedding_stats = getEmbeddingStats();
  invalidateHygieneCache();

  return NextResponse.json({
    ...res,
    embedding_stats,
    duration_ms: Date.now() - startedAt,
  });
}

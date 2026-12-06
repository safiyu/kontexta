import { checkAuth } from "@/lib/auth";
import { ensureDbInitialized } from "@/lib/db-init";
import { actionsCache, getActionsFingerprint } from "@/lib/route-cache";
import {
  getDatabase,
  getOpenActionsCount,
  harvestActions,
  type HarvestedItemKind,
  type HarvestedItemStatus,
} from "kxta-core";
import { NextRequest, NextResponse } from "next/server";

function parseBoolParam(val: string | null): boolean {
  return val === "1" || val === "true";
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = req.nextUrl;
  const includeJournal = parseBoolParam(searchParams.get("include_journal"));
  const forceRefresh = parseBoolParam(searchParams.get("refresh"));
  const db = getDatabase();
  const fingerprint = getActionsFingerprint(db);

  if (searchParams.get("count") === "1") {
    const cacheKey = `count|${includeJournal ? 1 : 0}|${fingerprint}`;
    if (!forceRefresh) {
      const cached = actionsCache.get(cacheKey);
      if (cached !== undefined) return NextResponse.json(cached);
    }
    const counts = getOpenActionsCount({ include_journal: includeJournal });
    actionsCache.set(cacheKey, counts);
    return NextResponse.json(counts);
  }

  const projectParam = searchParams.get("project_id");
  let project_id: number | null | undefined = undefined;
  if (projectParam === "kb") project_id = null;
  else if (projectParam !== null && /^\d+$/.test(projectParam)) project_id = Number(projectParam);

  const kindParam = searchParams.get("kind");
  const kind: HarvestedItemKind | undefined =
    kindParam === "action" || kindParam === "question" ? kindParam : undefined;

  const statusParam = searchParams.get("status");
  const status: HarvestedItemStatus | "all" | undefined =
    statusParam === "open" ||
    statusParam === "done" ||
    statusParam === "dismissed" ||
    statusParam === "all"
      ? statusParam
      : undefined;

  const tag = searchParams.get("tag") ?? undefined;
  const owner = searchParams.get("owner") ?? undefined;
  const query = searchParams.get("q") ?? undefined;
  const includeDone = parseBoolParam(searchParams.get("include_done"));
  const includeDismissed = parseBoolParam(searchParams.get("include_dismissed"));
  const staleDaysParam = Number(searchParams.get("stale_days"));
  const stale_days =
    Number.isInteger(staleDaysParam) && staleDaysParam > 0 ? staleDaysParam : undefined;
  const limitParam = Number(searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? limitParam : undefined;

  const cacheKey = JSON.stringify([
    "list",
    projectParam ?? "all",
    tag ?? "",
    owner ?? "",
    kind ?? "",
    status ?? "",
    includeJournal,
    includeDone,
    includeDismissed,
    stale_days ?? "",
    query ?? "",
    limit ?? "",
    fingerprint,
  ]);

  if (!forceRefresh) {
    const cached = actionsCache.get(cacheKey);
    if (cached !== undefined) return NextResponse.json(cached);
  }

  const result = harvestActions({
    project_id,
    tag,
    owner,
    kind,
    status,
    include_journal: includeJournal,
    include_done: includeDone,
    include_dismissed: includeDismissed,
    stale_days,
    query,
    limit,
  });

  actionsCache.set(cacheKey, result);
  return NextResponse.json(result);
}

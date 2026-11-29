import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { getDiff, getHistory, readFile, getDatabase } from "kxta-core";
import { DATA_DIR, ensureDbInitialized } from "@/lib/db-init";

const HASH_RE = /^[0-9a-f]{7,40}$/i;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) {
    return NextResponse.json({ error: `Invalid id: ${id}` }, { status: 400 });
  }

  const hash = req.nextUrl.searchParams.get("hash") ?? "";
  if (!HASH_RE.test(hash)) {
    return NextResponse.json({ error: "Valid commit hash is required" }, { status: 400 });
  }

  const toParam = req.nextUrl.searchParams.get("to");
  if (toParam && !HASH_RE.test(toParam)) {
    return NextResponse.json({ error: "Invalid target commit hash" }, { status: 400 });
  }

  try {
    const file = readFile(n);
    if (!file || !file.path) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    let repoDir = DATA_DIR;
    if (file.storage_type === "reference" && file.project_id) {
      const db = getDatabase();
      const project = db
        .prepare("SELECT path FROM projects WHERE id = ?")
        .get(file.project_id) as { path: string | null } | undefined;
      if (project?.path) repoDir = project.path;
    }

    let targetHash = toParam;
    if (!targetHash) {
      const history = await getHistory(repoDir, file.path);
      targetHash = history[0]?.hash ?? null;
    }

    if (!targetHash || targetHash === hash) {
      return NextResponse.json({ diff: "", from: targetHash ?? hash, to: hash });
    }

    const diff = await getDiff(repoDir, file.path, targetHash, hash);
    return NextResponse.json({ diff, from: targetHash, to: hash });
  } catch (error) {
    console.error("Failed to fetch diff:", error);
    return NextResponse.json({ error: "Failed to fetch diff" }, { status: 500 });
  }
}

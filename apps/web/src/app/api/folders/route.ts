import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { createFolder, getDatabase, isIndexedFile, listProjectFoldersWithFiles, FOLDER_SCAN_SKIP_DIRS } from "kxta-core";
import { DATA_DIR, ensureDbInitialized } from "@/lib/db-init";
import { isAbsolute, join, relative, resolve } from "node:path";

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const { projectId, name } = (body as { projectId?: unknown; name?: unknown }) ?? {};

  if (typeof name !== "string" || name.length === 0) {
    return NextResponse.json({ error: "Folder name is required" }, { status: 400 });
  }
  if (
    projectId !== undefined &&
    projectId !== null &&
    (typeof projectId !== "number" || !Number.isInteger(projectId) || projectId <= 0)
  ) {
    // Reject 0 explicitly: SQLite ids start at 1, and the `if (projectId)`
    // truthy check below would otherwise route 0 silently to the KB branch.
    return NextResponse.json({ error: "projectId must be a positive integer (omit or send null for the knowledge base)" }, { status: 400 });
  }
  // Reject obvious traversal before passing to filesystem code; createFolder
  // calls assertPathInside as a backstop.
  if (
    name.includes("\0") ||
    name.startsWith("/") || name.startsWith("\\") ||
    name.split(/[/\\]/).some((seg) => seg === "..")
  ) {
    return NextResponse.json({ error: "Invalid folder name" }, { status: 400 });
  }

  const db = getDatabase();
  let projectPath: string;

  if (projectId) {
    const project = db.prepare("SELECT path FROM projects WHERE id = ?").get(projectId) as { path: string } | undefined;
    if (!project || !project.path) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    projectPath = project.path;
  } else {
    projectPath = join(DATA_DIR, "knowledge");
  }
  try {
    const path = createFolder(projectPath, name, { dataDir: DATA_DIR });
    return NextResponse.json({ path });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Invalid folder name" }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("projectId");
  const db = getDatabase();

  let projectPath: string;

  if (projectId) {
    const projectIdNum = Number(projectId);
    if (!Number.isInteger(projectIdNum) || projectIdNum <= 0) {
      return NextResponse.json({ error: "Invalid projectId" }, { status: 400 });
    }
    const project = db.prepare("SELECT path FROM projects WHERE id = ?").get(projectIdNum) as { path: string } | undefined;
    if (!project || !project.path) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    projectPath = project.path;

    // Fast path: derive non-empty folders directly from indexed SQLite paths.
    // Mirrors the disk scan's rules exactly: a file under any dot-prefixed or
    // skipped directory (.github, .worktrees, node_modules, dist, ...) contributes nothing.
    const fileRows = db
      .prepare("SELECT path FROM files WHERE project_id = ?")
      .all(projectIdNum) as Array<{ path: string }>;
    if (fileRows.length > 0) {
      const folderSet = new Set<string>();
      const rootResolved = resolve(projectPath);
      for (const fr of fileRows) {
        if (!isIndexedFile(fr.path)) continue;
        const rel = relative(rootResolved, resolve(fr.path));
        if (!rel || rel.startsWith("..") || isAbsolute(rel)) continue;
        const parts = rel.split(/[/\\]/);
        const dirParts = parts.slice(0, -1);
        if (dirParts.some((seg) => seg.startsWith(".") || FOLDER_SCAN_SKIP_DIRS.has(seg))) continue;
        for (let i = 0; i < dirParts.length; i++) {
          folderSet.add(dirParts.slice(0, i + 1).join("/"));
        }
      }
      return NextResponse.json({
        folders: Array.from(folderSet).sort(),
        basePath: projectPath,
      });
    }

    const folders = listProjectFoldersWithFiles(projectPath, { dataDir: DATA_DIR }).map((f) =>
      f.replace(/\\/g, "/")
    );
    return NextResponse.json({ folders, basePath: projectPath });
  }

  projectPath = join(DATA_DIR, "knowledge");

  // Normalize to forward-slash keys: the UI treats folder keys as posix relative paths.
  // (Not cached: new/removed folders must show up immediately after any file write.)
  const folders = listProjectFoldersWithFiles(projectPath, { dataDir: DATA_DIR }).map((f) =>
    f.replace(/\\/g, "/")
  );
  return NextResponse.json({ folders, basePath: projectPath });
}


export async function DELETE(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  const { searchParams } = new URL(req.url);
  const projectId = searchParams.get("projectId");
  const folderName = searchParams.get("name");

  if (!folderName) {
    return NextResponse.json({ error: "Folder name is required" }, { status: 400 });
  }

  const db = getDatabase();
  let projectPath: string;

  // Coerce projectId to a number; treat "null"/missing/non-numeric as "no project".
  const projectIdNum =
    projectId && projectId !== "null" && Number.isInteger(Number(projectId)) && Number(projectId) > 0
      ? Number(projectId)
      : null;

  if (projectIdNum !== null) {
    const project = db.prepare("SELECT path FROM projects WHERE id = ?").get(projectIdNum) as { path: string } | undefined;
    if (!project || !project.path) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    projectPath = project.path;
  } else {
    projectPath = join(DATA_DIR, "knowledge");
  }

  try {
    const { deleteFolder } = await import("kxta-core");

    if (projectIdNum === null) {
      // Refuse deleting root knowledge folders: would wipe fixed buckets or the whole KB.
      const segments = folderName.split(/[/\\]/).filter(Boolean);
      if (segments.length <= 1) {
        const name = segments[0] || folderName;
        return NextResponse.json(
          { error: `Cannot delete root knowledge folder '${name}'. It's part of the fixed knowledge base layout. Delete subfolders inside it instead.` },
          { status: 400 }
        );
      }
      // KB folder: safe to delete from disk.
      deleteFolder(projectPath, folderName);
    } else {
      // Project folder: refuse. Un-indexing alone was a no-op: the
      // watcher (or the next "Scan for New Files") would re-ingest every
      // .md under the folder seconds later, making the deletion appear
      // to succeed and then silently revert. Until we have a persistent
      // ignore-list, the only honest answer is to disallow the action.
      return NextResponse.json(
        { error: "Cannot delete folders inside an external project. Use 'Unregister' to remove the whole project, or remove files from disk in your editor." },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Failed to delete folder:", error);
    return NextResponse.json({ 
      error: error.code === "ENOTEMPTY" ? "Folder is not empty" : "Failed to delete folder" 
    }, { status: 400 });
  }
}


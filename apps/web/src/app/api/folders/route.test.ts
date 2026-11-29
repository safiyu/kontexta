import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { GET } from "./route";
import { ensureDbInitialized } from "@/lib/db-init";
import { getDataDir, getDatabase, registerProject } from "kxta-core";

describe("GET /api/folders project fast path", () => {
  it("derives folders from indexed rows but ignores dot-dirs and skipped dirs exactly like the disk scan", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const db = getDatabase();
    const repoPath = join(dataDir, "folders-fast-path-repo");
    mkdirSync(repoPath, { recursive: true });
    const proj = registerProject("folders-fast-path-repo", repoPath);

    try {
      const insert = db.prepare(
        "INSERT INTO files (path, title, project_id, storage_type, content_class, content_hash, content) VALUES (?, ?, ?, 'reference', 'project', ?, ?)"
      );
      const rows = [
        "docs/guide/a.md",
        ".github/b.md",
        ".worktrees/wt/c.md",
        "pkg/.hidden/d.md",
        "node_modules/x/e.md",
        "dist/f.md",
        "root.md",
      ];
      rows.forEach((rel, i) => insert.run(join(repoPath, rel), rel, proj.id, `h${i}`, "x"));

      const res = await GET(new NextRequest(`http://localhost/api/folders?projectId=${proj.id}`));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.folders).toEqual(["docs", "docs/guide"]);
      expect(body.basePath).toBe(repoPath);
    } finally {
      rmSync(repoPath, { recursive: true, force: true });
    }
  });
});

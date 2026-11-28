import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GET } from "./route";
import { ensureDbInitialized } from "@/lib/db-init";
import { createFile, getDataDir, registerProject } from "kxta-core";

describe("hygiene API route (GET /api/hygiene)", () => {
  it("returns embedding stats and flags stale project references", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const repoDir = join(tmpdir(), `kxta-hyg-repo-${Date.now()}`);
    mkdirSync(join(repoDir, "src"), { recursive: true });
    writeFileSync(join(repoDir, "src", "alive.ts"), "export const ok = true;\n");

    try {
      registerProject("web-hyg-repo", repoDir);
      const doc = await createFile({
        title: "Architecture Refs",
        content: "See `src/alive.ts` and `src/gone.ts` for details.",
        destination: "knowledge",
        folder: "knowledge/notes",
        dataDir,
      });

      const res = await GET(new NextRequest("http://localhost/api/hygiene"));
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.embedding_stats.total_files).toBeGreaterThanOrEqual(1);
      expect(body.stale_references).toHaveLength(1);
      expect(body.stale_references[0]).toMatchObject({
        file_id: doc.id,
        referenced_path: "src/gone.ts",
      });
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });
});

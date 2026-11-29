import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GET } from "./route";
import { POST as resolvePOST } from "./resolve/route";
import { ensureDbInitialized } from "@/lib/db-init";
import { addTags, createFile, getDataDir, getTagsForFiles, readFile, registerProject } from "kxta-core";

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

  it("POST /api/hygiene/resolve supports dismiss, undismiss, replace_ref, and merge", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const repoDir = join(tmpdir(), `kxta-hyg-res-${Date.now()}`);
    mkdirSync(join(repoDir, "src", "v2"), { recursive: true });
    writeFileSync(join(repoDir, "src", "v2", "gone.ts"), "export const v2 = true;\n");

    try {
      registerProject("web-hyg-resolve-repo", repoDir);
      const doc = await createFile({
        title: "Resolve Ref Doc",
        content: "See `src/gone.ts` here.",
        destination: "knowledge",
        folder: "knowledge/notes",
        dataDir,
      });

      const listRes = await GET(new NextRequest("http://localhost/api/hygiene"));
      const report = await listRes.json();
      const target = report.stale_references.find((s: any) => s.file_id === doc.id);
      expect(target.suggestions).toContain("src/v2/gone.ts");

      // Dismiss then undismiss
      const dismissRes = await resolvePOST(
        new NextRequest("http://localhost/api/hygiene/resolve", {
          method: "POST",
          body: JSON.stringify({ action: "dismiss", kind: "stale", item_key: target.item_key }),
        })
      );
      expect(dismissRes.status).toBe(200);

      const hiddenReport = await (await GET(new NextRequest("http://localhost/api/hygiene"))).json();
      expect(hiddenReport.stale_references.some((s: any) => s.file_id === doc.id)).toBe(false);
      expect(hiddenReport.summary.dismissed_count).toBeGreaterThanOrEqual(1);

      await resolvePOST(
        new NextRequest("http://localhost/api/hygiene/resolve", {
          method: "POST",
          body: JSON.stringify({ action: "undismiss", kind: "stale", item_key: target.item_key }),
        })
      );

      // Replace stale reference
      const repRes = await resolvePOST(
        new NextRequest("http://localhost/api/hygiene/resolve", {
          method: "POST",
          body: JSON.stringify({
            action: "replace_ref",
            file_id: doc.id,
            old_path: "src/gone.ts",
            new_path: "src/v2/gone.ts",
          }),
        })
      );
      expect(repRes.status).toBe(200);
      expect(readFile(doc.id).content).toContain("`src/v2/gone.ts`");

      // Merge duplicates with tag copy
      const docB = await createFile({
        title: "Merge Target",
        content: "Secondary section.",
        destination: "knowledge",
        folder: "knowledge/notes",
        dataDir,
      });
      addTags(docB.id, ["merged-tag"]);

      const mergeRes = await resolvePOST(
        new NextRequest("http://localhost/api/hygiene/resolve", {
          method: "POST",
          body: JSON.stringify({
            action: "merge",
            keep_id: doc.id,
            remove_id: docB.id,
          }),
        })
      );
      expect(mergeRes.status).toBe(200);
      expect(readFile(doc.id).content).toContain("Secondary section.");
      expect(getTagsForFiles([doc.id]).get(doc.id)).toContain("merged-tag");
    } finally {
      rmSync(repoDir, { recursive: true, force: true });
    }
  });
});

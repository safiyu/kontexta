import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, closeDatabase } from "../../src/db/index.js";
import { createFile } from "../../src/files/index.js";
import { registerProject } from "../../src/metadata/index.js";
import { analyzeKnowledgeHygiene } from "../../src/retrieval/hygiene.js";
import type { EmbedFn } from "../../src/inference/embeddings.js";

const fakeEmbed: EmbedFn = async (texts) =>
  texts.map((t) => {
    const s = t.toLowerCase();
    if (s.includes("retry") || s.includes("backoff")) return [1, 0.1, 0];
    if (s.includes("auth") || s.includes("token")) return [0, 1, 0.1];
    return [0, 0, 1];
  });

describe("retrieval/hygiene", () => {
  let dir: string;
  let dataDir: string;
  let repoDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kxta-hygiene-"));
    dataDir = join(dir, "data");
    repoDir = join(dir, "repo");
    mkdirSync(join(dataDir, "knowledge", "notes"), { recursive: true });
    mkdirSync(join(dataDir, "knowledge", "dictionary"), { recursive: true });
    mkdirSync(join(repoDir, "src"), { recursive: true });
    writeFileSync(join(repoDir, "src", "real-file.ts"), "export const x = 1;\n");
    createDatabase(join(dir, "test.db"));
  });

  afterEach(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
  });

  it("detects near-duplicates, note-vs-dictionary overlaps, and stale repo references", async () => {
    registerProject("demo-repo", repoDir);

    const dupA = await createFile({
      title: "Retry Policy A",
      content: "Exponential backoff retry guide with `src/real-file.ts` and `src/deleted-file.ts`.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const dupB = await createFile({
      title: "Retry Policy B",
      content: "Retry with exponential backoff across workers.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const dictAuth = await createFile({
      title: "Auth Dictionary",
      content: "Canonical auth token rules.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    const noteAuth = await createFile({
      title: "Auth Scratchpad",
      content: "Scratch thoughts about auth tokens.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const report = await analyzeKnowledgeHygiene({
      backfill_embeddings: true,
      embedFn: fakeEmbed,
      duplicate_threshold: 0.9,
      overlap_threshold: 0.85,
    });

    // Near-duplicate pair
    expect(report.duplicates.some(
      (d) =>
        (d.file_a.id === dupA.id && d.file_b.id === dupB.id) ||
        (d.file_a.id === dupB.id && d.file_b.id === dupA.id)
    )).toBe(true);

    // Note vs dictionary overlap
    expect(report.dictionary_overlaps.some(
      (o) => o.note.id === noteAuth.id && o.dictionary.id === dictAuth.id
    )).toBe(true);

    // Stale reference: src/deleted-file.ts flagged, src/real-file.ts NOT flagged
    expect(report.stale_references).toHaveLength(1);
    expect(report.stale_references[0]).toMatchObject({
      file_id: dupA.id,
      referenced_path: "src/deleted-file.ts",
      project_name: "demo-repo",
    });
  });

  it("ignores indented code fences, strips ?query strings, ignores node_modules, and keeps accurate stale counts", async () => {
    mkdirSync(join(repoDir, "node_modules", "pkg"), { recursive: true });
    registerProject("demo-repo", repoDir);

    await createFile({
      title: "Ref Edge Cases",
      content: [
        "Live link [real](src/real-file.ts?v=1#top) and package `node_modules/pkg/missing.js`.",
        "  ```ts",
        "  // `src/inside-indented-fence.ts`",
        "  ```",
        "Missing one `src/missing-one.ts` and missing two `src/missing-two.ts`.",
      ].join("\n"),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const report = await analyzeKnowledgeHygiene({ limit: 1 });
    expect(report.summary.stale_references_count).toBe(2);
    expect(report.stale_references).toHaveLength(1);
    expect(report.stale_references[0].referenced_path).toBe("src/missing-one.ts");
  });
});

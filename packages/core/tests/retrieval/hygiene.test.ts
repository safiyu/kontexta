import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, closeDatabase } from "../../src/db/index.js";
import { createFile } from "../../src/files/index.js";
import { registerProject } from "../../src/metadata/index.js";
import { analyzeKnowledgeHygiene } from "../../src/retrieval/hygiene.js";
import {
  dismissHygieneItem,
  editStaleReferenceLine,
  replaceStaleReference,
  resolveDuplicateFiles,
  undismissHygieneItem,
} from "../../src/retrieval/hygiene-actions.js";
import { readFile } from "../../src/files/index.js";
import { addTags, getTagsForFiles } from "../../src/metadata/index.js";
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

  it("suggests replacement paths for moved repo files and supports replace/edit/dismiss/merge actions", async () => {
    mkdirSync(join(repoDir, "src", "features"), { recursive: true });
    writeFileSync(join(repoDir, "src", "features", "auth.ts"), "export const auth = true;\n");
    registerProject("demo-repo", repoDir);

    const refDoc = await createFile({
      title: "Moved Path Doc",
      content: [
        "See `src/auth.ts#token` and [auth](src/auth.ts:12) for setup.",
        "```ts",
        "// keep `src/auth.ts` inside code fence",
        "```",
        "Check `src/unrelated-zzz-missing.ts` as well.",
      ].join("\n"),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const otherDoc = await createFile({
      title: "Second Auth Doc",
      content: "Also links to `./src/auth.ts`.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const report = await analyzeKnowledgeHygiene();
    const movedRef = report.stale_references.find(
      (s) => s.file_id === refDoc.id && s.referenced_path === "src/auth.ts"
    );
    expect(movedRef).toBeTruthy();
    expect(movedRef?.suggestions).toContain("src/features/auth.ts");
    expect(movedRef?.line_context).toContain("src/auth.ts#token");

    const unrelatedRef = report.stale_references.find(
      (s) => s.referenced_path === "src/unrelated-zzz-missing.ts"
    );
    expect(unrelatedRef?.suggestions).toEqual([]);

    // Dismiss & restore
    dismissHygieneItem("stale", unrelatedRef!.item_key, "example only");
    const afterDismiss = await analyzeKnowledgeHygiene();
    expect(afterDismiss.summary.dismissed_count).toBe(1);
    expect(afterDismiss.stale_references.some((s) => s.item_key === unrelatedRef!.item_key)).toBe(false);

    const withDismissed = await analyzeKnowledgeHygiene({ include_dismissed: true });
    expect(withDismissed.stale_references.find((s) => s.item_key === unrelatedRef!.item_key)?.dismissed).toBe(true);
    expect(undismissHygieneItem("stale", unrelatedRef!.item_key)).toBe(true);

    // Replace stale reference across both docs (skipping fenced code block)
    const replaceRes = await replaceStaleReference({
      fileId: refDoc.id,
      oldPath: "src/auth.ts",
      newPath: "src/features/auth.ts",
      applyToAllFiles: true,
      dataDir,
    });
    expect(replaceRes.total_replacements).toBe(3);
    expect(readFile(refDoc.id).content).toContain("`src/features/auth.ts#token`");
    expect(readFile(refDoc.id).content).toContain("[auth](src/features/auth.ts:12)");
    expect(readFile(refDoc.id).content).toContain("// keep `src/auth.ts` inside code fence");
    expect(readFile(otherDoc.id).content).toContain("`./src/features/auth.ts`");

    // Edit/remove line
    await editStaleReferenceLine({
      fileId: refDoc.id,
      line: 5,
      action: "remove_line",
      dataDir,
    });
    expect(readFile(refDoc.id).content).not.toContain("src/unrelated-zzz-missing.ts");

    // Merge duplicates with tag migration
    const keepDoc = await createFile({
      title: "Canonical Spec",
      content: "Primary architecture rules.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    const dupDoc = await createFile({
      title: "Extra Spec",
      content: "Extra notes to fold in.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    addTags(keepDoc.id, ["arch"]);
    addTags(dupDoc.id, ["arch", "security"]);

    const merged = await resolveDuplicateFiles({
      keepId: keepDoc.id,
      removeId: dupDoc.id,
      mode: "merge",
      dataDir,
    });
    expect(merged.copied_tags).toEqual(["security"]);
    expect(readFile(keepDoc.id).content).toContain("Extra notes to fold in.");
    expect(getTagsForFiles([keepDoc.id]).get(keepDoc.id)).toEqual(expect.arrayContaining(["arch", "security"]));
    expect(() => readFile(dupDoc.id)).toThrow();
  });

  it("handles $ tokens and combined :line#anchor in replacePathInMarkdown and cleans dismissals on duplicate resolve", async () => {
    const dollarDoc = await createFile({
      title: "Route Refs",
      content: "See `src/auth.ts:42#top` and [link](src/auth.ts).",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const rep = await replaceStaleReference({
      fileId: dollarDoc.id,
      oldPath: "src/auth.ts",
      newPath: "src/routes/$id.tsx",
      dataDir,
    });
    expect(rep.total_replacements).toBe(2);
    expect(readFile(dollarDoc.id).content).toBe(
      "See `src/routes/$id.tsx:42#top` and [link](src/routes/$id.tsx)."
    );

    const a = await createFile({
      title: "Cleanup A",
      content: "Alpha rules.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    const b = await createFile({
      title: "Cleanup B",
      content: "Beta rules.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const pairKey = `${Math.min(a.id, b.id)}:${Math.max(a.id, b.id)}`;
    dismissHygieneItem("duplicate", pairKey, "temp");

    await resolveDuplicateFiles({
      keepId: a.id,
      removeId: b.id,
      mode: "keep",
      dataDir,
    });

    const after = await analyzeKnowledgeHygiene({ include_dismissed: true });
    expect(after.summary.dismissed_count).toBe(0);
  });

  it("ignores physical project repo files in duplicate/overlap analysis and rejects resolving project files", async () => {
    const proj = registerProject("demo-repo", repoDir);

    const kbDoc = await createFile({
      title: "Repo Synced Architecture",
      content: "Retry with exponential backoff across workers.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });

    const repoCopy = join(repoDir, "src", "copied-arch.md");
    writeFileSync(repoCopy, "Retry with exponential backoff across workers.\n");
    // Index the physical project file
    const { discoverFiles } = await import("../../src/metadata/index.js");
    discoverFiles(proj.id, dataDir);

    const { getDatabase } = await import("../../src/db/index.js");
    const db = getDatabase();
    const projectFileRow = db
      .prepare("SELECT id FROM files WHERE path = ?")
      .get(repoCopy) as { id: number };

    const report = await analyzeKnowledgeHygiene({
      backfill_embeddings: true,
      embedFn: fakeEmbed,
      duplicate_threshold: 0.9,
      overlap_threshold: 0.8,
    });

    expect(
      report.duplicates.some(
        (d) => d.file_a.id === projectFileRow.id || d.file_b.id === projectFileRow.id
      )
    ).toBe(false);
    expect(
      report.dictionary_overlaps.some(
        (o) => o.note.id === projectFileRow.id || o.dictionary.id === projectFileRow.id
      )
    ).toBe(false);

    await expect(
      resolveDuplicateFiles({
        keepId: kbDoc.id,
        removeId: projectFileRow.id,
        mode: "keep",
        dataDir,
      })
    ).rejects.toThrow(/Knowledge Base files/i);
  });

  it("reports active git branch and staleness disclaimer for checked project repos", async () => {
    mkdirSync(join(repoDir, ".git"), { recursive: true });
    writeFileSync(join(repoDir, ".git", "HEAD"), "ref: refs/heads/feature/demo\n");
    const proj = registerProject("branch-repo", repoDir);

    await createFile({
      title: "Branch Ref Doc",
      content: "Missing file `src/branched-file.ts` in repo.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const report = await analyzeKnowledgeHygiene({ project_id: proj.id });
    expect(report.stale_references_disclaimer).toMatch(/active git branch/i);
    expect(report.checked_projects).toEqual([
      { id: proj.id, name: "branch-repo", branch: "feature/demo" },
    ]);
    expect(report.stale_references).toHaveLength(1);
    expect(report.stale_references[0].project_branch).toBe("feature/demo");
  });
});

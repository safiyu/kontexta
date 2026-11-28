import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, closeDatabase, getDatabase } from "../../src/db/index.js";
import { createFile } from "../../src/files/index.js";
import { chunkDocument, syncFileChunks } from "../../src/retrieval/chunker.js";
import { encodeVector } from "../../src/retrieval/vectors.js";

describe("retrieval/chunker", () => {
  let dir: string;
  let dataDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kxta-chunker-"));
    dataDir = join(dir, "data");
    mkdirSync(join(dataDir, "knowledge"), { recursive: true });
    createDatabase(join(dir, "test.db"));
  });

  afterEach(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
  });

  it("splits markdown into heading-aware chunks with hierarchical paths and ignores fenced headings", () => {
    const md = [
      "Intro preamble paragraph.",
      "",
      "# Auth",
      "Overview of auth.",
      "",
      "## Token Rotation",
      "Rotate tokens every 24h.",
      "```bash",
      "# not a heading",
      "echo ok",
      "```",
      "",
      "# Billing",
      "Stripe webhooks live here.",
    ].join("\n");

    const chunks = chunkDocument("Platform Guide", md);
    expect(chunks.map((c) => c.heading_path)).toEqual([
      "Platform Guide",
      "Auth",
      "Auth > Token Rotation",
      "Billing",
    ]);
    expect(chunks[1].content).not.toContain("Stripe webhooks");
    expect(chunks[2].content).toContain("# not a heading");
    expect(chunks[2].line_start).toBe(6);
    expect(chunks[3].line_start).toBe(13);
  });

  it("splits oversized sections on paragraph/line boundaries with accurate line ranges", () => {
    const body = Array.from({ length: 20 }, (_, i) => `Paragraph ${i}: ${"x".repeat(80)}`).join("\n\n");
    const md = `## Long Section\n${body}`;

    const chunks = chunkDocument("Doc", md, { maxChars: 450, overlapChars: 60 });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.heading_path === "Long Section")).toBe(true);
    expect(chunks[0].line_start).toBe(1);
    expect(chunks[chunks.length - 1].line_end).toBeGreaterThan(chunks[0].line_end);
  });

  it("splits a single unwrapped line exceeding maxChars into bounded chunks", () => {
    const words = Array.from({ length: 80 }, (_, i) => `token${i}`).join(" ");
    const chunks = chunkDocument("SingleLine", `## Body\n${words}`, {
      maxChars: 220,
      overlapChars: 30,
    });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.content.length <= 220)).toBe(true);
  });

  it("syncFileChunks preserves cached embeddings for unchanged chunks", async () => {
    const file = await createFile({
      title: "Cache Doc",
      content: "## A\nStable text A.\n\n## B\nOriginal text B.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const db = getDatabase();
    // Seed fake embeddings on both initial chunks
    const vecA = encodeVector([1, 0, 0]);
    const vecB = encodeVector([0, 1, 0]);
    db.prepare("UPDATE file_chunks SET embedding = ?, embedding_model = 'm', embedding_dim = 3 WHERE file_id = ? AND heading = 'A'").run(vecA, file.id);
    db.prepare("UPDATE file_chunks SET embedding = ?, embedding_model = 'm', embedding_dim = 3 WHERE file_id = ? AND heading = 'B'").run(vecB, file.id);

    // Edit only section B; section A's content_hash is unchanged
    syncFileChunks(file.id, "Cache Doc", "## A\nStable text A.\n\n## B\nUpdated text B.");

    const rows = db
      .prepare("SELECT heading, embedding FROM file_chunks WHERE file_id = ? ORDER BY chunk_index")
      .all(file.id) as Array<{ heading: string; embedding: Buffer | null }>;

    expect(rows).toHaveLength(2);
    expect(rows[0].heading).toBe("A");
    expect(rows[0].embedding).not.toBeNull();
    expect(rows[1].heading).toBe("B");
    expect(rows[1].embedding).toBeNull();
  });
});

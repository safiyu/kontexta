import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, closeDatabase } from "../../src/db/index.js";
import { createFile } from "../../src/files/index.js";
import { bundleSearch } from "../../src/bundle/index.js";
import { hybridSearch } from "../../src/retrieval/hybrid.js";
import {
  decodeVector,
  encodeVector,
  ensureChunksAndEmbeddings,
  getCachedVectorSlab,
  getEmbeddingStats,
  invalidateVectorSlabCache,
} from "../../src/retrieval/vectors.js";
import type { EmbedFn } from "../../src/inference/embeddings.js";

// Deterministic keyword-concept embedder: maps distinct synonyms to orthogonal axes
// so semantic matches work offline with zero ONNX weights.
const fakeEmbed: EmbedFn = async (texts) =>
  texts.map((t) => {
    const s = t.toLowerCase();
    const authAxis =
      s.includes("oauth") || s.includes("jwt") || s.includes("login") || s.includes("authentication") || s.includes("credential")
        ? 1
        : 0;
    const dbAxis = s.includes("postgres") || s.includes("sqlite") || s.includes("database") ? 1 : 0;
    const billingAxis = s.includes("stripe") || s.includes("invoice") || s.includes("payment") ? 1 : 0;
    return [authAxis + 0.05, dbAxis + 0.05, billingAxis + 0.05];
  });

describe("retrieval/hybrid", () => {
  let dir: string;
  let dataDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kxta-hybrid-"));
    dataDir = join(dir, "data");
    mkdirSync(join(dataDir, "knowledge", "notes"), { recursive: true });
    mkdirSync(join(dataDir, "knowledge", "dictionary"), { recursive: true });
    createDatabase(join(dir, "test.db"));
  });

  afterEach(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
  });

  it("finds semantic vector matches with zero keyword overlap and fuses BM25 + vector via RRF", async () => {
    const semanticOnly = await createFile({
      title: "JWT Guide",
      content: "## Overview\nUse short-lived OAuth credentials for mobile clients.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const both = await createFile({
      title: "Login Runbook",
      content: "## Authentication\nAuthentication troubleshooting and OAuth refresh steps.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const unrelated = await createFile({
      title: "Database Migrations",
      content: "## SQLite\nHow to run postgres and sqlite migrations.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    // Query uses "authentication" (no keyword "oauth"/"jwt" in semanticOnly!)
    const res = await hybridSearch({
      query: "authentication",
      embedFn: fakeEmbed,
      min_vector_score: 0.5,
    });

    expect(res.mode).toBe("hybrid");
    const ids = res.matches.map((m) => m.id);
    // "both" hits BM25 + vector -> ranked #1
    expect(ids[0]).toBe(both.id);
    // "semanticOnly" hits via vector leg even though it never mentions "authentication"
    expect(ids).toContain(semanticOnly.id);
    expect(res.matches.find((m) => m.id === semanticOnly.id)?.match_source).toBe("vector");
    expect(ids).not.toContain(unrelated.id);
  });

  it("falls back cleanly to BM25 when embedding model is unavailable", async () => {
    const f = await createFile({
      title: "Payments",
      content: "Stripe webhook handling.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const res = await hybridSearch({
      query: "Stripe",
      embedFn: async () => null,
    });

    expect(res.mode).toBe("bm25_fallback");
    expect(res.matches.map((m) => m.id)).toEqual([f.id]);
  });

  it("bundleSearch with hybrid + chunk_level packs only the matching heading section", async () => {
    const filler = "Unrelated filler line. ".repeat(40);
    await createFile({
      title: "Platform Architecture",
      content: [
        `## Intro\n${filler}`,
        "## Authentication Flow\nUse OAuth PKCE and rotate JWT tokens.",
        `## Appendix\n${filler}`,
      ].join("\n\n"),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const chunkBundle = await bundleSearch(
      { query: "authentication" },
      { format: "xml", hybrid: true, chunk_level: true, embedFn: fakeEmbed }
    );

    expect(chunkBundle.meta.included).toHaveLength(1);
    expect(chunkBundle.meta.included[0].section).toBe("Authentication Flow");
    expect(chunkBundle.bundle).toContain('section="Authentication Flow"');
    expect(chunkBundle.bundle).toContain("OAuth PKCE");
    expect(chunkBundle.bundle).not.toContain("Unrelated filler line");
  });

  it("bm25_fallback and non-hybrid bundleSearch select the lexically matching heading section", async () => {
    const filler = "Introductory background text. ".repeat(15);
    await createFile({
      title: "API Operations",
      content: [
        `## Intro\n${filler}`,
        "## Rate Limits\nConfigure token bucket throttling per tenant.",
        `## Changelog\n${filler}`,
      ].join("\n\n"),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const fallback = await hybridSearch({
      query: "Rate Limits throttling",
      embedFn: async () => null,
    });
    expect(fallback.mode).toBe("bm25_fallback");
    expect(fallback.matches[0].best_chunk?.heading_path).toBe("Rate Limits");

    const lexicalBundle = await bundleSearch(
      { query: "Rate Limits throttling" },
      { format: "xml", hybrid: false, chunk_level: true }
    );
    expect(lexicalBundle.meta.included[0].section).toBe("Rate Limits");
    expect(lexicalBundle.bundle).toContain("token bucket throttling");
    expect(lexicalBundle.bundle).not.toContain("Introductory background text");
  });

  it("excludes journal files in SQL when exclude_journal is true", async () => {
    const j = await createFile({
      title: "Journal Entry",
      content: "Deployment checklist completed cleanly.",
      destination: "knowledge",
      folder: "knowledge/journal",
      dataDir,
    });
    const note = await createFile({
      title: "Deployment Note",
      content: "Deployment checklist steps for prod.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const res = await hybridSearch({
      query: "Deployment checklist",
      limit: 1,
      exclude_journal: true,
      embedFn: async () => null,
    });
    expect(res.matches.map((m) => m.id)).toEqual([note.id]);
    expect(res.matches.map((m) => m.id)).not.toContain(j.id);
  });

  it("hydrates best_chunk and vector_score via two-stage vector scan", async () => {
    const multiSection = await createFile({
      title: "Service Guide",
      content: [
        "# Intro",
        "Postgres setup overview.",
        "",
        "## OAuth Tokens",
        "Rotate JWT credentials every 15 minutes.",
      ].join("\n"),
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });

    const res = await hybridSearch({
      query: "authentication",
      embedFn: fakeEmbed,
      min_vector_score: 0.5,
    });

    const match = res.matches.find((m) => m.id === multiSection.id);
    expect(match).toBeTruthy();
    expect(match!.vector_score).toBeGreaterThanOrEqual(0.5);
    expect(match!.best_chunk?.heading).toBe("OAuth Tokens");
    expect(match!.best_chunk?.content).toContain("Rotate JWT credentials");
    expect(match!.best_chunk?.line_start).toBeGreaterThan(1);
  });

  it("decodes aligned buffers zero-copy and caches/invalidates the contiguous vector slab", async () => {
    const encoded = encodeVector([3, 4, 0]);
    const decoded = decodeVector(encoded);
    expect(decoded.length).toBe(3);
    expect(decoded[0]).toBeCloseTo(0.6, 5);
    expect(decoded[1]).toBeCloseTo(0.8, 5);

    // Unaligned slice must fall back safely
    const padded = Buffer.allocUnsafe(encoded.byteLength + 1);
    encoded.copy(padded, 1);
    const unaligned = decodeVector(padded.subarray(1));
    expect(unaligned[0]).toBeCloseTo(0.6, 5);

    await createFile({
      title: "Billing Guide",
      content: "## Stripe\nHandle stripe invoice webhooks.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    await hybridSearch({ query: "billing", embedFn: fakeEmbed, min_vector_score: 0.3 });
    const slab1 = getCachedVectorSlab();
    expect(slab1).toBeTruthy();
    const slab2 = getCachedVectorSlab();
    expect(slab2).toBe(slab1);

    await createFile({
      title: "OAuth Setup",
      content: "## Keys\nOAuth credential rotation guide.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    await hybridSearch({ query: "oauth", embedFn: fakeEmbed, min_vector_score: 0.3 });
    const slab3 = getCachedVectorSlab();
    expect(slab3).toBeTruthy();
    expect(slab3).not.toBe(slab1);
    expect(slab3!.count).toBeGreaterThan(slab1!.count);

    invalidateVectorSlabCache();
  });

  it("getEmbeddingStats and batched ensureChunksAndEmbeddings handle multi-file backfill accurately", async () => {
    const f1 = await createFile({
      title: "Backfill One",
      content: "## A\nPostgres connection pooling tuning guide.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const f2 = await createFile({
      title: "Backfill Two",
      content: "## B\nOAuth token rotation runbook.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const db = (await import("../../src/db/index.js")).getDatabase();
    db.prepare("DELETE FROM file_chunks").run();
    expect(getEmbeddingStats()).toMatchObject({ total_files: 2, chunked_files: 0, total_chunks: 0, embedded_chunks: 0 });

    const res = await ensureChunksAndEmbeddings({ fileIds: [f1.id, f2.id], embedFn: fakeEmbed });
    expect(res.model_available).toBe(true);
    expect(res.chunked_files).toBe(2);
    expect(res.embedded_chunks).toBeGreaterThanOrEqual(2);

    const stats = getEmbeddingStats();
    expect(stats.total_files).toBe(2);
    expect(stats.chunked_files).toBe(2);
    expect(stats.total_chunks).toBe(stats.embedded_chunks);
  });

  it("chunks >100 files across multiple bounded Step A batches without exhausting heap", async () => {
    const db = (await import("../../src/db/index.js")).getDatabase();
    const insertFile = db.prepare(
      "INSERT INTO files (path, title, project_id, storage_type, content_hash, content) VALUES (?, ?, NULL, 'local', ?, ?)"
    );
    const total = 105;
    db.transaction(() => {
      for (let idx = 0; idx < total; idx++) {
        insertFile.run(
          `${dataDir}/knowledge/notes/batch-${idx}.md`,
          `Batch ${idx}`,
          `hash-${idx}`,
          `## Entry ${idx}\nPostgres connection pooling note ${idx}.`
        );
      }
    })();

    const res = await ensureChunksAndEmbeddings({ embedFn: fakeEmbed, maxEmbed: 0 });
    expect(res.chunked_files).toBe(total);
    expect(getEmbeddingStats().chunked_files).toBe(total);
  });
});

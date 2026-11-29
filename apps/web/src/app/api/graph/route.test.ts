import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { ensureDbInitialized } from "@/lib/db-init";
import { addTags, createFile, getDataDir } from "kxta-core";

describe("graph API route (GET /api/graph)", () => {
  it("returns nodes, shared-tag edges, and backlink edges while hiding journal by default", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();

    const target = await createFile({
      title: "Auth Architecture",
      content: "Core auth design doc",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    addTags(target.id, ["security"]);

    const referencing = await createFile({
      title: "Session Notes",
      content: "Builds on Auth Architecture for cookies",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    addTags(referencing.id, ["security"]);

    const journalEntry = await createFile({
      title: "Journal Worklog",
      content: "Daily session log",
      destination: "knowledge",
      folder: "journal/demo",
      dataDir,
    });

    const defaultRes = await GET(new NextRequest("http://localhost/api/graph"));
    expect(defaultRes.status).toBe(200);
    const defaultBody = await defaultRes.json();

    const defaultNodeIds = defaultBody.nodes.map((n: any) => n.id);
    expect(defaultNodeIds).toContain(target.id);
    expect(defaultNodeIds).toContain(referencing.id);
    expect(defaultNodeIds).not.toContain(journalEntry.id);
    expect(defaultBody.tags).toEqual(["security"]);
    expect(Array.isArray(defaultBody.projects)).toBe(true);
    expect(defaultBody.nodes.find((n: any) => n.id === target.id)?.updated_at).toBeTruthy();
    expect(
      defaultBody.edges.some(
        (e: any) =>
          e.kind === "link" &&
          e.source === referencing.id &&
          e.target === target.id
      )
    ).toBe(true);
    expect(
      defaultBody.edges.some(
        (e: any) =>
          e.kind === "tag" &&
          ((e.source === target.id && e.target === referencing.id) ||
            (e.source === referencing.id && e.target === target.id))
      )
    ).toBe(true);

    const withJournalRes = await GET(new NextRequest("http://localhost/api/graph?include_journal=1"));
    expect(withJournalRes.status).toBe(200);
    const withJournalBody = await withJournalRes.json();
    expect(withJournalBody.nodes.map((n: any) => n.id)).toContain(journalEntry.id);
  });

  it("ignores generic README backlinks, excludes worktree paths, and prioritizes KB nodes", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const { getDatabase } = await import("kxta-core");
    const db = getDatabase();

    const r1 = await createFile({
      title: "README",
      content: "See README for setup details across packages.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const r2 = await createFile({
      title: "README",
      content: "Another README mentioning README everywhere.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });

    // Inject a synthetic worktree row directly to simulate legacy DB state
    const { mkdirSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { registerProject } = await import("kxta-core");
    const repoPath = join(dataDir, "wt-repo");
    mkdirSync(repoPath, { recursive: true });
    const proj = registerProject("wt-repo", repoPath);
    try {
      db.prepare(
        "INSERT INTO files (path, title, project_id, storage_type, content_class, content_hash, content) VALUES (?, ?, ?, 'reference', 'project', 'h1', ?)"
      ).run(`${repoPath}/.worktrees/wt-1/README.md`, "README", proj.id, "Worktree README");
      db.prepare(
        "INSERT INTO files (path, title, project_id, storage_type, content_class, content_hash, content) VALUES (?, ?, ?, 'reference', 'project', 'h2', ?)"
      ).run(`${repoPath}/README.md`, "Project Root Doc", proj.id, "Root doc");

      const res = await GET(new NextRequest("http://localhost/api/graph"));
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.nodes.some((n: any) => n.path.includes(".worktrees"))).toBe(false);
      // KB files must appear before project files
      const firstProjectIdx = body.nodes.findIndex((n: any) => n.project_id !== null);
      const lastKbIdx = body.nodes.reduce(
        (acc: number, n: any, i: number) => (n.project_id === null ? i : acc),
        -1
      );
      if (firstProjectIdx !== -1 && lastKbIdx !== -1) {
        expect(lastKbIdx).toBeLessThan(firstProjectIdx);
      }
      expect(
        body.edges.some(
          (e: any) =>
            e.kind === "link" &&
            ((e.source === r1.id && e.target === r2.id) || (e.source === r2.id && e.target === r1.id))
        )
      ).toBe(false);
    } finally {
      rmSync(repoPath, { recursive: true, force: true });
    }
  });

  it("extracts markdown links, wiki-links, #id refs, and cross-scope repo path mentions", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const { mkdirSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { getDatabase, registerProject } = await import("kxta-core");
    const db = getDatabase();

    const targetMd = await createFile({
      title: "Zero Trust Policy",
      content: "Service mesh mTLS rules.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    const wikiTarget = await createFile({
      title: "Telemetry Pipeline",
      content: "OpenTelemetry collector setup.",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    const idTarget = await createFile({
      title: "Incident Runbook",
      content: "Escalation checklist.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const mdSlug = targetMd.path.split(/[\\/]/).pop()!;
    const repoPath = join(dataDir, "graph-link-repo");
    mkdirSync(repoPath, { recursive: true });
    const proj = registerProject("graph-link-repo", repoPath);

    try {
      const insertProj = db
        .prepare(
          "INSERT INTO files (path, title, project_id, storage_type, content_class, content_hash, content) VALUES (?, ?, ?, 'reference', 'project', 'hl1', ?)"
        )
        .run(`${repoPath}/src/gateway/proxy.ts`, "Gateway Proxy", proj.id, "export function proxy() {}");
      const projFileId = Number(insertProj.lastInsertRowid);

      const hub = await createFile({
        title: "Platform Architecture Hub",
        content: [
          `See [Zero Trust](${mdSlug}) for policy.`,
          `Also read [[Telemetry Pipeline]] for traces.`,
          `Follow #${idTarget.id} during outages.`,
          `Implementation lives in \`src/gateway/proxy.ts\`.`,
        ].join("\n"),
        destination: "knowledge",
        folder: "knowledge/notes",
        dataDir,
      });

      const res = await GET(new NextRequest("http://localhost/api/graph"));
      expect(res.status).toBe(200);
      const body = await res.json();

      const hasLink = (a: number, b: number) =>
        body.edges.some(
          (e: any) =>
            e.kind === "link" && ((e.source === a && e.target === b) || (e.source === b && e.target === a))
        );

      expect(hasLink(hub.id, targetMd.id)).toBe(true);
      expect(hasLink(hub.id, wikiTarget.id)).toBe(true);
      expect(hasLink(hub.id, idTarget.id)).toBe(true);
      expect(hasLink(hub.id, projFileId)).toBe(true);
    } finally {
      rmSync(repoPath, { recursive: true, force: true });
    }
  });

  it("computes semantic edges from file_chunks embeddings and falls back to TF-IDF when unembedded", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const { getDatabase, encodeVector, getEmbeddingStats } = await import("kxta-core");
    const db = getDatabase();
    const modelId = getEmbeddingStats().model_id;

    // 1. Embedded files: embA and embB share direction [1, 0, 0], embC is orthogonal [0, 1, 0]
    const embA = await createFile({
      title: "Vector Alpha",
      content: "First embedded doc about something.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const embB = await createFile({
      title: "Vector Beta",
      content: "Second embedded doc with completely different surface words.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const embC = await createFile({
      title: "Vector Gamma",
      content: "Third orthogonal embedded doc.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const upsertChunk = db.prepare(
      `INSERT INTO file_chunks (file_id, chunk_index, content, content_hash, embedding, embedding_model, embedding_dim)
       VALUES (?, 0, ?, ?, ?, ?, 3)
       ON CONFLICT(file_id, chunk_index) DO UPDATE SET
         embedding = excluded.embedding,
         embedding_model = excluded.embedding_model,
         embedding_dim = excluded.embedding_dim`
    );
    upsertChunk.run(embA.id, "alpha", "ha", encodeVector([0.99, 0.1, 0]), modelId);
    upsertChunk.run(embB.id, "beta", "hb", encodeVector([0.98, 0.14, 0]), modelId);
    upsertChunk.run(embC.id, "gamma", "hc", encodeVector([0, 0, 1]), modelId);

    // 2. Unembedded files: TF-IDF fallback links rich shared Kubernetes vocabulary
    const k8sA = await createFile({
      title: "Ingress TLS Rollout",
      content: "Configure kubernetes ingress controller with cert-manager and acme tls certificates across namespaces.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const k8sB = await createFile({
      title: "Cluster Certificate Renewal",
      content: "Renew tls certificates via cert-manager issuers inside kubernetes ingress workloads.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const res = await GET(new NextRequest("http://localhost/api/graph?project_id=kb"));
    expect(res.status).toBe(200);
    const body = await res.json();

    const embEdge = body.edges.find(
      (e: any) =>
        e.kind === "semantic" &&
        e.method === "embedding" &&
        ((e.source === embA.id && e.target === embB.id) || (e.source === embB.id && e.target === embA.id))
    );
    expect(embEdge).toBeTruthy();
    expect(embEdge.similarity).toBeGreaterThanOrEqual(0.9);

    const orthogonalEdge = body.edges.find(
      (e: any) =>
        e.kind === "semantic" &&
        ((e.source === embA.id && e.target === embC.id) || (e.source === embC.id && e.target === embA.id))
    );
    expect(orthogonalEdge).toBeUndefined();

    const tfidfEdge = body.edges.find(
      (e: any) =>
        e.kind === "semantic" &&
        e.method === "tfidf" &&
        ((e.source === k8sA.id && e.target === k8sB.id) || (e.source === k8sB.id && e.target === k8sA.id))
    );
    expect(tfidfEdge).toBeTruthy();
    expect(tfidfEdge.similarity).toBeGreaterThanOrEqual(0.22);
  });
});

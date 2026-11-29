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
});

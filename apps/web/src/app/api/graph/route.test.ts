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
});

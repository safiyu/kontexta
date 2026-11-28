import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { ensureDbInitialized } from "@/lib/db-init";
import { createFile, getDataDir } from "kxta-core";

describe("search API route (GET /api/search)", () => {
  it("finds a file by bare numeric id even when title and content lack that number", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const file = await createFile({
      title: "Alpha Architecture",
      content: "Details about the authentication pipeline",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    const res = await GET(new NextRequest(`http://localhost/api/search?q=${file.id}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0].id).toBe(file.id);
    expect(body[0].title).toBe("Alpha Architecture");
  });

  it("ranks exact bare numeric id match first, keeps FTS matches below, and deduplicates", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const first = await createFile({
      title: "First Note",
      content: "Mentions number 2 in the body",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });
    const second = await createFile({
      title: "Second Note",
      content: "Also references 2 here",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    const res = await GET(new NextRequest(`http://localhost/api/search?q=${second.id}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body[0].id).toBe(second.id);
    const ids = body.map((r: any) => r.id);
    expect(ids).toContain(first.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("falls back to FTS text matches when bare numeric id does not exist", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const file = await createFile({
      title: "Roadmap 2026",
      content: "Milestones for 2026 release",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    const res = await GET(new NextRequest("http://localhost/api/search?q=2026"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0].id).toBe(file.id);
  });

  it("supports explicit id prefixes (#id, id:id, id: id, file:id, file_id:id)", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const target = await createFile({
      title: "Target File",
      content: "No numbers here",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });
    await createFile({
      title: `Mentions ${target.id}`,
      content: `Body contains ${target.id}`,
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    const queries = [
      `#${target.id}`,
      `id:${target.id}`,
      `id: ${target.id}`,
      `id:#${target.id}`,
      `file:${target.id}`,
      `file_id:${target.id}`,
    ];

    for (const q of queries) {
      const res = await GET(
        new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`)
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toHaveLength(1);
      expect(body[0].id).toBe(target.id);
    }
  });

  it("returns [] with 200 for nonexistent explicit id or #0", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    await createFile({
      title: "Only File",
      content: "Contains 0 and 999999",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    for (const q of ["#0", "id:0", "#999999", "id:999999"]) {
      const res = await GET(
        new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`)
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
    }
  });

  it("supports bare GID and gid: prefix lookup", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const file = await createFile({
      title: "Synced Note",
      content: "Global identity test",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    expect(file.gid).toBeTruthy();

    for (const q of [file.gid!, `gid:${file.gid}`]) {
      const res = await GET(
        new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`)
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toHaveLength(1);
      expect(body[0].id).toBe(file.id);
      expect(body[0].gid).toBe(file.gid);
    }

    const missingRes = await GET(
      new NextRequest(`http://localhost/api/search?q=${encodeURIComponent("999@0000000000000000")}`)
    );
    expect(missingRes.status).toBe(200);
    expect(await missingRes.json()).toEqual([]);
  });

  it("continues to support standard FTS text search", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const file = await createFile({
      title: "Mythical Creatures",
      content: "A unicorn lives in the forest",
      destination: "knowledge",
      folder: "knowledge",
      dataDir,
    });

    const res = await GET(new NextRequest("http://localhost/api/search?q=unicorn"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0].id).toBe(file.id);
  });

  it("returns [] for empty or whitespace-only query and 400 for malformed FTS syntax", async () => {
    ensureDbInitialized();

    const emptyRes = await GET(new NextRequest("http://localhost/api/search?q=%20%20"));
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual([]);

    const badRes = await GET(new NextRequest("http://localhost/api/search?q=foo%20OR"));
    expect(badRes.status).toBe(400);
  });

  it("excludes journal files from text search by default, includes them with include_journal=1, and always allows direct ID/GID lookup", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();
    const journalFile = await createFile({
      title: "Journal Zesty Entry",
      content: "Agent session log containing zestykeyword",
      destination: "knowledge",
      folder: "journal/demo",
      dataDir,
    });
    const noteFile = await createFile({
      title: "Curated Note",
      content: "Curated knowledge containing zestykeyword",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    // Default text search excludes journal
    const defaultRes = await GET(new NextRequest("http://localhost/api/search?q=zestykeyword"));
    expect(defaultRes.status).toBe(200);
    const defaultBody = await defaultRes.json();
    expect(defaultBody.map((r: any) => r.id)).toEqual([noteFile.id]);

    // include_journal=1 includes journal
    const includeRes = await GET(
      new NextRequest("http://localhost/api/search?q=zestykeyword&include_journal=1")
    );
    expect(includeRes.status).toBe(200);
    const includeBody = await includeRes.json();
    const includeIds = includeBody.map((r: any) => r.id);
    expect(includeIds).toContain(journalFile.id);
    expect(includeIds).toContain(noteFile.id);

    // Direct #id, bare id, and gid lookups still find the journal file without include_journal=1
    for (const q of [`#${journalFile.id}`, String(journalFile.id), journalFile.gid!]) {
      const idRes = await GET(
        new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`)
      );
      expect(idRes.status).toBe(200);
      const idBody = await idRes.json();
      expect(idBody).toHaveLength(1);
      expect(idBody[0].id).toBe(journalFile.id);
    }
  });

  it("supports inline filters: tag:, kind:, is:fav, in:journal, and combined text + filter", async () => {
    ensureDbInitialized();
    const { addTags, setFavorite } = await import("kxta-core");
    const dataDir = getDataDir();

    const dictFile = await createFile({
      title: "API Glossary",
      content: "Canonical auth definitions for tokens",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir,
    });
    addTags(dictFile.id, ["auth"]);
    setFavorite(dictFile.id, true);

    const noteFile = await createFile({
      title: "Draft Auth Note",
      content: "Scratch thoughts on auth tokens",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    addTags(noteFile.id, ["auth"]);

    const journalFile = await createFile({
      title: "Session Auth Log",
      content: "Tokens debugged in session",
      destination: "knowledge",
      folder: "journal/demo",
      dataDir,
    });

    // tag: only
    const tagRes = await GET(new NextRequest("http://localhost/api/search?q=tag%3Aauth"));
    expect(tagRes.status).toBe(200);
    const tagIds = (await tagRes.json()).map((r: any) => r.id);
    expect(tagIds).toContain(dictFile.id);
    expect(tagIds).toContain(noteFile.id);

    // tag: + kind: + text
    const combinedRes = await GET(
      new NextRequest("http://localhost/api/search?q=tag%3Aauth%20kind%3Adictionary%20tokens")
    );
    expect(combinedRes.status).toBe(200);
    expect((await combinedRes.json()).map((r: any) => r.id)).toEqual([dictFile.id]);

    // is:fav
    const favRes = await GET(new NextRequest("http://localhost/api/search?q=is%3Afav"));
    expect(favRes.status).toBe(200);
    expect((await favRes.json()).map((r: any) => r.id)).toEqual([dictFile.id]);

    // in:journal
    const journalRes = await GET(new NextRequest("http://localhost/api/search?q=in%3Ajournal"));
    expect(journalRes.status).toBe(200);
    expect((await journalRes.json()).map((r: any) => r.id)).toEqual([journalFile.id]);
  });

  it("handles quoted tags with spaces, invalid kind filters, malformed FTS quotes, and journal filtering before LIMIT 50", async () => {
    ensureDbInitialized();
    const { addTags } = await import("kxta-core");
    const dataDir = getDataDir();

    const spaced = await createFile({
      title: "Spaced Tag Doc",
      content: "Body for spaced tag test",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    addTags(spaced.id, ["my tag"]);

    // Quoted tag value with space should stay as one token
    const spacedRes = await GET(
      new NextRequest(`http://localhost/api/search?q=${encodeURIComponent('tag:"my tag"')}`)
    );
    expect(spacedRes.status).toBe(200);
    expect((await spacedRes.json()).map((r: any) => r.id)).toEqual([spaced.id]);

    // Invalid kind filter returns [] with 200 instead of 500
    const badKindRes = await GET(new NextRequest("http://localhost/api/search?q=kind%3Afoo"));
    expect(badKindRes.status).toBe(200);
    expect(await badKindRes.json()).toEqual([]);

    // Unterminated quote returns 400 (never 500)
    const unclosedRes = await GET(new NextRequest("http://localhost/api/search?q=%22unclosed"));
    expect(unclosedRes.status).toBe(400);

    // Journal filtering happens in SQL BEFORE LIMIT 50 so >50 matching journal files cannot crowd out a note
    const oldNote = await createFile({
      title: "Curated Tagged Note",
      content: "Non-journal match",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    addTags(oldNote.id, ["crowded"]);

    for (let i = 0; i < 55; i++) {
      const jf = await createFile({
        title: `Journal Crowder ${i}`,
        content: `Log ${i}`,
        destination: "knowledge",
        folder: "journal/demo",
        dataDir,
      });
      addTags(jf.id, ["crowded"]);
    }

    const crowdedRes = await GET(new NextRequest("http://localhost/api/search?q=tag%3Acrowded"));
    expect(crowdedRes.status).toBe(200);
    expect((await crowdedRes.json()).map((r: any) => r.id)).toEqual([oldNote.id]);
  });

  it("uses hybrid search + returns best_chunk and vector matches when embeddings exist in file_chunks", async () => {
    ensureDbInitialized();
    const { encodeVector, getDatabase, inferenceRuntime } = await import("kxta-core");
    const { vi } = await import("vitest");
    const dataDir = getDataDir();

    const file = await createFile({
      title: "Chunked Guide",
      content: "## Intro\nSetup guide.\n\n## Rate Limits\nConfigure token bucket throttling.",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const db = getDatabase();
    db.prepare(
      "UPDATE file_chunks SET embedding = ?, embedding_model = 'Xenova/all-MiniLM-L6-v2', embedding_dim = 3 WHERE file_id = ? AND heading = 'Rate Limits'"
    ).run(encodeVector([1, 0, 0]), file.id);

    const spy = vi.spyOn(inferenceRuntime, "getModelSession").mockResolvedValue({
      config: { modelId: "Xenova/all-MiniLM-L6-v2", device: "cpu", timeoutMs: 100 },
      device: "cpu",
      cacheDir: dataDir,
      loadedAt: Date.now(),
      memoryRssBytes: 0,
      instance: async () => ({ tolist: () => [[1, 0, 0]] }),
    } as any);

    try {
      // Query "burst" has zero keyword overlap with file, so only vector leg finds it
      const res = await GET(new NextRequest("http://localhost/api/search?q=burst"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toHaveLength(1);
      expect(body[0].id).toBe(file.id);
      expect(body[0].match_source).toBe("vector");
      expect(body[0].best_chunk?.heading_path).toBe("Rate Limits");
      expect(body[0].best_chunk?.content).toBeUndefined();

      // Journal files should be excluded by default in hybrid search too
      const journalFile = await createFile({
        title: "Daily Journal Log",
        content: "## Morning\nJournal log discussing token bucket burst limits.",
        destination: "knowledge",
        folder: "knowledge/journal",
        dataDir,
      });
      db.prepare(
        "UPDATE file_chunks SET embedding = ?, embedding_model = 'Xenova/all-MiniLM-L6-v2', embedding_dim = 3 WHERE file_id = ?"
      ).run(encodeVector([1, 0, 0]), journalFile.id);

      const defaultRes = await GET(new NextRequest("http://localhost/api/search?q=burst"));
      const defaultIds = (await defaultRes.json()).map((r: any) => r.id);
      expect(defaultIds).toEqual([file.id]);
      expect(defaultIds).not.toContain(journalFile.id);
    } finally {
      spy.mockRestore();
    }
  });
});

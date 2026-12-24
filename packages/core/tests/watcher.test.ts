import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createDatabase, closeDatabase, getDatabase } from "../src/db/index.js";
import { createFileWatcher, handleWatcherAdd, updateFileHash, type WatcherEvent } from "../src/watcher/index.js";
import { createFile } from "../src/files/index.js";
import fs from "node:fs";
import path from "node:path";

const TEST_DB = path.join(import.meta.dirname, "test-watcher.db");
const TEST_DATA = path.join(import.meta.dirname, "test-watch-data");

beforeEach(() => {
  fs.mkdirSync(path.join(TEST_DATA, "knowledge"), { recursive: true });
  createDatabase(TEST_DB);
});

afterEach(() => {
  closeDatabase();
  if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
  if (fs.existsSync(TEST_DATA)) fs.rmSync(TEST_DATA, { recursive: true });
});

describe("watcher", () => {
  it("emits change event when a tracked file is modified", async () => {
    const projDir = path.join(TEST_DATA, "test-proj");
    fs.mkdirSync(projDir, { recursive: true });
    const db = getDatabase();
    const result = db.prepare("INSERT INTO projects (name, slug, path) VALUES (?, ?, ?)").run("Test Proj", "test-proj", projDir);
    const projectId = Number(result.lastInsertRowid);

    const file = await createFile({
      title: "Watched",
      content: "original",
      destination: "project",
      projectId,
      dataDir: TEST_DATA,
    });

    const events: WatcherEvent[] = [];
    const watcher = createFileWatcher([TEST_DATA], (event) => events.push(event));

    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(file.path, "modified content");
    await new Promise((r) => setTimeout(r, 1500));

    await watcher.close();

    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.some((e) => e.type === "change")).toBe(true);
  });

  it("ingests a .mmd file dropped into the knowledge dir", async () => {
    const events: WatcherEvent[] = [];
    const watcher = createFileWatcher([TEST_DATA], (event) => events.push(event));

    await new Promise((r) => setTimeout(r, 500));
    const mmdPath = path.join(TEST_DATA, "knowledge", "diagram.mmd");
    fs.writeFileSync(mmdPath, "graph TD\nA-->B");
    await new Promise((r) => setTimeout(r, 1500));

    await watcher.close();

    expect(events.some((e) => e.type === "add" && e.path === mmdPath)).toBe(true);

    const db = getDatabase();
    const row = db
      .prepare("SELECT path, title FROM files WHERE path = ?")
      .get(mmdPath) as { path: string; title: string } | undefined;
    expect(row).toBeDefined();
    expect(row!.path.endsWith(".mmd")).toBe(true);
    expect(row!.title.includes(".mmd")).toBe(false);
  });

  it("ignores symlinks inside knowledge pointing outside", () => {
    const outsideDir = path.join(import.meta.dirname, "test-watch-outside");
    fs.mkdirSync(outsideDir, { recursive: true });
    const secretFile = path.join(outsideDir, "secret.md");
    fs.writeFileSync(secretFile, "outside secret");

    const linkPath = path.join(TEST_DATA, "knowledge", "escape-link.md");
    try {
      fs.symlinkSync(secretFile, linkPath);
      const knowledgeDir = path.join(TEST_DATA, "knowledge");

      handleWatcherAdd(linkPath, [knowledgeDir]);
      updateFileHash(linkPath, [knowledgeDir]);

      const db = getDatabase();
      const row = db.prepare("SELECT id FROM files WHERE path = ?").get(linkPath);
      expect(row).toBeUndefined();
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("updateFileHash ignores regular files reached through a symlinked directory or outside watched roots", () => {
    const outsideDir = path.join(import.meta.dirname, "test-watch-outside-dir");
    fs.mkdirSync(outsideDir, { recursive: true });
    const secretFile = path.join(outsideDir, "secret.md");
    fs.writeFileSync(secretFile, "outside secret");

    const dirLink = path.join(TEST_DATA, "knowledge", "linked-dir");
    try {
      fs.symlinkSync(outsideDir, dirLink);
      const knowledgeDir = path.join(TEST_DATA, "knowledge");
      const linkedFile = path.join(dirLink, "secret.md");

      // Inside knowledgeDirs via symlinked directory
      updateFileHash(linkedFile, [knowledgeDir]);
      // Outside any registered project or knowledgeDirs (empty knowledgeDirs)
      updateFileHash(secretFile, []);

      const db = getDatabase();
      expect(db.prepare("SELECT id FROM files WHERE path = ?").get(linkedFile)).toBeUndefined();
      expect(db.prepare("SELECT id FROM files WHERE path = ?").get(secretFile)).toBeUndefined();
    } finally {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  it("can be closed without errors", async () => {
    const watcher = createFileWatcher([TEST_DATA], () => {});
    await new Promise((r) => setTimeout(r, 200));
    await expect(watcher.close()).resolves.not.toThrow();
  });
});

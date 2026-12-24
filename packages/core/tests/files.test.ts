/**
 * Tests for file operations module
 */

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, rmSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDatabase, closeDatabase, getDatabase } from "../src/db/index.js";
import {
  createFile,
  readFile,
  updateFile,
  deleteFile,
  listFiles,
  moveFile,
  computeHash,
  slugify,
  listProjectFolders,
} from "../src/files/index.js";
import { assertAbsolutePathInside, assertPathInside } from "../src/util/safety.js";

import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
const TEST_DATA_DIR = mkdtempSync(join(tmpdir(), "kontexta-test-"));
const testDir = TEST_DATA_DIR;
const TEST_DB_PATH = join(TEST_DATA_DIR, "test.db");

describe("File Operations", () => {
  beforeEach(() => {
    // Clean up and create test data directory
    if (existsSync(TEST_DATA_DIR)) {
      rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    }
    mkdirSync(TEST_DATA_DIR, { recursive: true });
    mkdirSync(join(TEST_DATA_DIR, "knowledge"), { recursive: true });

    // Initialize database
    createDatabase(TEST_DB_PATH);
  });

  afterEach(() => {
    closeDatabase();
    if (existsSync(TEST_DATA_DIR)) {
      rmSync(TEST_DATA_DIR, { recursive: true, force: true });
    }
  });

  test("slugify converts name to slug", async () => {
    expect(slugify("Hello World")).toBe("hello-world");
    expect(slugify("Test File 123")).toBe("test-file-123");
    expect(slugify("Multiple   Spaces")).toBe("multiple-spaces");
    expect(slugify("Special!@#$%Characters")).toBe("special-characters");
  });

  test("computeHash generates SHA-256 hex digest", async () => {
    const hash = computeHash("test content");
    expect(hash).toHaveLength(64); // SHA-256 produces 64 hex characters
    expect(hash).toMatch(/^[a-f0-9]+$/);
  });

  test("creates knowledge base file on disk and indexes it", async () => {
    const file = await createFile({
      title: "My Knowledge",
      content: "This is my knowledge base content",
      destination: "knowledge",
      folder: "knowledge",
      tags: ["test", "knowledge"],
      dataDir: TEST_DATA_DIR,
    });

    expect(file.id).toBeGreaterThan(0);
    expect(file.title).toBe("My Knowledge");
    expect(file.storage_type).toBe("local");
    expect(file.content).toBe("This is my knowledge base content");

    // Verify virtual path
    const expectedPath = join(TEST_DATA_DIR, "knowledge", "knowledge", "my-knowledge.md");
    expect(file.path).toBe(expectedPath);
    // Knowledge base files are now contained in SQLite and not directly on disk
    expect(existsSync(expectedPath)).toBe(false);
    expect(readFile(file.id).content).toBe("This is my knowledge base content");

    // Verify FTS index
    const db = getDatabase();
    const ftsResult = db.prepare("SELECT rowid FROM fts_index WHERE fts_index MATCH ?").get("knowledge") as { rowid: number } | undefined;
    expect(ftsResult).toBeDefined();
    expect(ftsResult?.rowid).toBe(file.id);

    // Verify tags
    const tags = db.prepare(`
      SELECT tags.name FROM tags
      JOIN file_tags ON tags.id = file_tags.tag_id
      WHERE file_tags.file_id = ?
    `).all(file.id) as { name: string }[];

    expect(tags.map(t => t.name)).toEqual(expect.arrayContaining(["test", "knowledge"]));
  });

  test("creates kontexta project doc", async () => {
    const db = getDatabase();

    // Create a project first
    db.prepare("INSERT INTO projects (name, slug, description) VALUES (?, ?, ?)").run(
      "Test Project",
      "test-project",
      "A test project"
    );

    const project = db.prepare("SELECT id FROM projects WHERE slug = ?").get("test-project") as { id: number };

    const file = await createFile({
      title: "Project Doc",
      content: "Project documentation content",
      destination: "kontexta",
      projectId: project.id,
      dataDir: TEST_DATA_DIR,
    });

    expect(file.storage_type).toBe("local");
    expect(file.project_id).toBe(project.id);

    // Verify virtual file path is under data/projects/test-project/
    const expectedPath = join(TEST_DATA_DIR, "projects", "test-project", "project-doc.md");
    expect(file.path).toBe(expectedPath);
    expect(file.content).toBe("Project documentation content");
    expect(readFile(file.id).content).toBe("Project documentation content");
  });

  test("reads file content by id", async () => {
    const created = await createFile({
      title: "Test Read",
      content: "Content to read",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    const read = readFile(created.id);

    expect(read.id).toBe(created.id);
    expect(read.title).toBe("Test Read");
    expect(read.content).toBe("Content to read");
  });

  test("updates file content and hash", async () => {
    const created = await createFile({
      title: "Test Update",
      content: "Original content",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    const originalHash = created.content_hash;

    const updated = await updateFile(created.id, "Updated content", TEST_DATA_DIR);

    expect(updated.id).toBe(created.id);
    expect(updated.content_hash).not.toBe(originalHash);
    expect(updated.content_hash).toBe(computeHash("Updated content"));

    // Verify content in DB was updated
    expect(readFile(created.id).content).toBe("Updated content");

    // Verify FTS index was updated by searching
    const db = getDatabase();
    const ftsResult = db.prepare("SELECT rowid FROM fts_index WHERE fts_index MATCH ?").get("Updated") as { rowid: number } | undefined;
    expect(ftsResult).toBeDefined();
    expect(ftsResult?.rowid).toBe(created.id);
  });

  test("soft deletes file", async () => {
    const created = await createFile({
      title: "Test Delete",
      content: "To be deleted",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    deleteFile(created.id);

    const db = getDatabase();

    // Verify file is deleted from database
    const fileResult = db.prepare("SELECT * FROM files WHERE id = ?").get(created.id);
    expect(fileResult).toBeUndefined();

    // Verify FTS index is deleted - search should not find it
    const ftsResult = db.prepare("SELECT rowid FROM fts_index WHERE fts_index MATCH ?").get("deleted") as { rowid: number } | undefined;
    // The search might find nothing or might find other files, but shouldn't find our deleted file
    if (ftsResult) {
      expect(ftsResult.rowid).not.toBe(created.id);
    }
  });

  test("lists all files", async () => {
    const file1 = await createFile({
      title: "File 1",
      content: "Content 1",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    // Wait at least 1 second to ensure different timestamps (SQLite datetime has second precision)
    await new Promise(resolve => setTimeout(resolve, 1100));

    const file2 = await createFile({
      title: "File 2",
      content: "Content 2",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    const files = listFiles({ dataDir: TEST_DATA_DIR });

    expect(files).toHaveLength(2);
    // Files should be ordered by updated_at DESC, so file2 should be first
    expect(files[0].id).toBe(file2.id);
    expect(files[1].id).toBe(file1.id);
  });

  test("filters by storage_type", async () => {
    const db = getDatabase();

    // Create a project
    db.prepare("INSERT INTO projects (name, slug, path) VALUES (?, ?, ?)").run(
      "Test Project",
      "test-project",
      join(TEST_DATA_DIR, "external")
    );

    const project = db.prepare("SELECT id FROM projects WHERE slug = ?").get("test-project") as { id: number };

    await createFile({
      title: "Knowledge File",
      content: "Knowledge",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    await createFile({
      title: "Project File",
      content: "Project",
      destination: "project",
      projectId: project.id,
      dataDir: TEST_DATA_DIR,
    });

    const localFiles = listFiles({
      dataDir: TEST_DATA_DIR,
      filters: { storage_type: "local" },
    });

    const referenceFiles = listFiles({
      dataDir: TEST_DATA_DIR,
      filters: { storage_type: "reference" },
    });

    expect(localFiles).toHaveLength(1);
    expect(localFiles[0].title).toBe("Knowledge File");

    expect(referenceFiles).toHaveLength(1);
    expect(referenceFiles[0].title).toBe("Project File");
  });

  test("moves file on disk and updates DB path", async () => {
    const created = await createFile({
      title: "Test Move",
      content: "Move me",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });

    const originalPath = created.path;
    const newPath = join(TEST_DATA_DIR, "knowledge", "knowledge", "moved", "test-move.md");

    const moved = moveFile(created.id, newPath, TEST_DATA_DIR);

    expect(moved.path).toBe(newPath);
    // Knowledge base files are now stored inline in SQLite
    expect(existsSync(newPath)).toBe(false);
    expect(existsSync(originalPath)).toBe(false);

    // Verify content is preserved
    expect(readFile(created.id).content).toBe("Move me");
  });

  test("creates a .mmd file when format is 'mmd'", async () => {
    const file = await createFile({
      title: "Flow Diagram",
      content: "graph TD\nA-->B",
      destination: "knowledge",
      folder: "mermaid",
      dataDir: TEST_DATA_DIR,
      format: "mmd",
    });
    expect(file.path.endsWith(".mmd")).toBe(true);
    expect(file.path.endsWith(".md.mmd")).toBe(false);
  });

  test("defaults to .md when format is omitted", async () => {
    const file = await createFile({
      title: "Plain Note",
      content: "hello",
      destination: "knowledge",
      folder: "knowledge",
      dataDir: TEST_DATA_DIR,
    });
    expect(file.path.endsWith(".md")).toBe(true);
  });

  test("listProjectFolders handles symlink loops safely", () => {
    // Synchronous — no floating promise; symlinkSync is imported at top level.
    const projDir = join(TEST_DATA_DIR, "symloop-proj");
    mkdirSync(join(projDir, "src"), { recursive: true });
    // Create a circular symlink: src/loop -> src
    try {
      symlinkSync(join(projDir, "src"), join(projDir, "src", "loop"), "dir");
    } catch (err: any) {
      if (err?.code === "EPERM" && process.platform === "win32") return;
      throw err;
    }

    const folders = listProjectFolders(projDir);
    expect(folders).toContain("src");
    // The symlink itself must be skipped — not recursed into
    expect(folders).not.toContain(join("src", "loop"));
  });

  test("createFile classifies file under knowledge/dictionary as 'dictionary'", async () => {
    const rec = await createFile({
      title: "SLT System IDs",
      content: "# SLT System IDs\n",
      destination: "knowledge",
      folder: "knowledge/dictionary/slt",
      dataDir: testDir,
    });
    expect(rec.content_class).toBe("dictionary");
  });

  test("createFile classifies file under knowledge/notes as 'note'", async () => {
    const rec = await createFile({
      title: "PPROD Cutover Notes",
      content: "# Notes\n",
      destination: "knowledge",
      folder: "knowledge/notes/incidents",
      dataDir: testDir,
    });
    expect(rec.content_class).toBe("note");
  });

  test("createFile classifies clip target (knowledge/urlclips) as 'dictionary'", async () => {
    const rec = await createFile({
      title: "Some Clip",
      content: "clipped body",
      destination: "knowledge",
      folder: "knowledge/urlclips",
      dataDir: testDir,
    });
    expect(rec.content_class).toBe("dictionary");
  });

  test("createFile leaves content_class null for legacy KB path (knowledge root)", async () => {
    const rec = await createFile({
      title: "profile",
      content: "legacy",
      destination: "knowledge",
      dataDir: testDir,
    });
    // profile.md at knowledge root is legacy — not under any named subfolder
    expect(rec.content_class).toBeNull();
  });

  test("moveFile updates content_class when crossing dictionary <-> notes", async () => {
    const created = await createFile({
      title: "Movable",
      content: "hello",
      destination: "knowledge",
      folder: "knowledge/dictionary/misc",
      dataDir: testDir,
    });
    expect(created.content_class).toBe("dictionary");

    const targetPath = join(testDir, "knowledge", "knowledge", "notes", "misc", "movable.md");
    mkdirSync(join(testDir, "knowledge", "knowledge", "notes", "misc"), { recursive: true });

    const moved = moveFile(created.id, targetPath, testDir);
    expect(moved.content_class).toBe("note");
  });

  test("moveFile sets content_class to null when moving into legacy path", async () => {
    const created = await createFile({
      title: "Movable2",
      content: "hello",
      destination: "knowledge",
      folder: "knowledge/dictionary/misc",
      dataDir: testDir,
    });
    const targetPath = join(testDir, "knowledge", "knowledge", "misc", "movable2.md");
    mkdirSync(join(testDir, "knowledge", "knowledge", "misc"), { recursive: true });

    const moved = moveFile(created.id, targetPath, testDir);
    expect(moved.content_class).toBeNull();
  });

  test("migration 008: content_class column, index, and check constraint", () => {
    const db = getDatabase();

    const cols = db.prepare("PRAGMA table_info(files)").all() as Array<{ name: string; type: string }>;
    expect(cols.map((c) => c.name)).toContain("content_class");

    const indexes = db.prepare("PRAGMA index_list(files)").all() as Array<{ name: string }>;
    expect(indexes.map((i) => i.name)).toContain("idx_files_content_class");

    expect(() =>
      db.prepare(
        "INSERT INTO files (path, title, storage_type, content_class) VALUES (?, ?, ?, ?)"
      ).run("/tmp/__ct_check__.md", "check", "local", "not-a-valid-class")
    ).toThrow();
  });

  test("listFiles with include_content=false omits content and returns exact UTF-8 content_bytes", async () => {
    const body = "Multi-byte body 🚀 café — hello world";
    const created = await createFile({
      title: "Metadata Only Entry",
      content: body,
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir: testDir,
    });

    const full = listFiles({ dataDir: testDir, filters: { project_id: null } });
    const fullRow = full.find((f) => f.id === created.id)!;
    expect(fullRow.content).toBe(body);

    const light = listFiles({
      dataDir: testDir,
      filters: { project_id: null, include_content: false },
    });
    const lightRow = light.find((f) => f.id === created.id)!;
    expect(lightRow.content).toBeUndefined();
    expect(lightRow.content_bytes).toBe(Buffer.byteLength(body, "utf-8"));
    expect(lightRow.content_chars).toBe(Array.from(body).length);
    expect(lightRow.title).toBe("Metadata Only Entry");
  });

  test("include_content=false derives content_bytes/content_chars for reference files from fts_index without disk reads", () => {
    const db = getDatabase();
    const body = "# Architecture Spec\n\nIndexed reference body — café.";
    const res = db
      .prepare("INSERT INTO files (path, title, project_id, storage_type, content_hash, content) VALUES (?, ?, NULL, 'reference', 'h1', NULL)")
      .run("/nonexistent/spec.md", "Architecture Spec");
    const fileId = Number(res.lastInsertRowid);
    db.prepare("INSERT INTO fts_index (rowid, title, content) VALUES (?, ?, ?)").run(fileId, "Architecture Spec", body);

    const light = listFiles({ dataDir: testDir, filters: { include_content: false } });
    const refRow = light.find((f) => f.id === fileId)!;
    expect(refRow.content).toBeUndefined();
    expect(refRow.content_bytes).toBe(Buffer.byteLength(body, "utf-8"));
    expect(refRow.content_chars).toBe(Array.from(body).length);
  });
});

describe("Path Safety (assertPathInside)", () => {
  // resolve is imported from node:path at the top of the file (ESM — no require()).

  test("prevents directory traversal", () => {
    expect(() => assertPathInside("/base", "../escaped")).toThrow(/escapes base directory/);
  });
  test("rejects absolute paths", () => {
    expect(() => assertPathInside("/base", "/absolute/path")).toThrow(/absolute paths are not allowed/);
  });
  test("rejects null bytes", () => {
    expect(() => assertPathInside("/base", "file\0name")).toThrow(/null byte/);
  });
  test("resolves valid paths", () => {
    expect(assertPathInside("/base", "sub/file.md")).toBe(join(resolve("/base"), "sub/file.md"));
  });
  test("rejects file symlink, dangling symlink, and directory symlink inside base", () => {
    const base = mkdtempSync(join(tmpdir(), "kxta-safe-base-"));
    const outside = mkdtempSync(join(tmpdir(), "kxta-safe-out-"));
    try {
      mkdirSync(join(base, "real"), { recursive: true });
      const realTarget = join(outside, "secret.md");
      symlinkSync(realTarget, join(base, "dangling.md"));
      symlinkSync(outside, join(base, "dir-link"));

      // Write target so file symlink is non-dangling
      writeFileSync(realTarget, "top-secret", "utf8");
      symlinkSync(realTarget, join(base, "file-link.md"));

      expect(assertPathInside(base, "real/ok.md")).toBe(join(resolve(base), "real/ok.md"));
      expect(() => assertPathInside(base, "file-link.md")).toThrow(/symlink/i);
      expect(() => assertPathInside(base, "dangling.md")).toThrow(/symlink/i);
      expect(() => assertPathInside(base, "dir-link/note.md")).toThrow(/symlink/i);

      expect(assertAbsolutePathInside(base, join(base, "real/ok.md"))).toBe(join(resolve(base), "real/ok.md"));
      expect(() => assertAbsolutePathInside(base, join(outside, "secret.md"))).toThrow(/escapes base directory/);
      expect(() => assertAbsolutePathInside(base, join(base, "dir-link/note.md"))).toThrow(/symlink/i);
      expect(() => assertAbsolutePathInside(base, join(base, "file-link.md"))).toThrow(/symlink/i);
    } finally {
      rmSync(base, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

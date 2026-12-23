import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createDatabase, closeDatabase, getDatabase } from "../../src/db/index.js";
import { applyRemoteOp } from "../../src/storage/apply.js";
import { UnappliableOpError } from "../../src/storage/errors.js";
import { resolveSyncPath } from "../../src/storage/paths.js";
import { resetDataDirCache } from "../../src/util/paths.js";
import type { Op } from "../../src/storage/op.js";

describe("remote sync path safety", () => {
  let dataDir: string;
  let outsideDir: string;
  let prevDataDir: string | undefined;

  beforeEach(() => {
    dataDir = mkdtempSync(join(tmpdir(), "kxta-sync-safe-data-"));
    outsideDir = mkdtempSync(join(tmpdir(), "kxta-sync-safe-out-"));
    prevDataDir = process.env.KONTEXTA_DATA_DIR;
    process.env.KONTEXTA_DATA_DIR = dataDir;
    resetDataDirCache();
    mkdirSync(join(dataDir, "knowledge"), { recursive: true });
    createDatabase(join(dataDir, "test.db"));
  });

  afterEach(() => {
    closeDatabase();
    if (prevDataDir === undefined) delete process.env.KONTEXTA_DATA_DIR;
    else process.env.KONTEXTA_DATA_DIR = prevDataDir;
    resetDataDirCache();
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  it("resolveSyncPath rejects traversal, null bytes, outside paths, and symlinks", () => {
    const dirLink = join(dataDir, "knowledge", "evil-dir");
    symlinkSync(outsideDir, dirLink);

    expect(() => resolveSyncPath(undefined, "../escaped.md")).toThrow(UnappliableOpError);
    expect(() => resolveSyncPath(join(outsideDir, "x.md"), undefined)).toThrow(UnappliableOpError);
    expect(() => resolveSyncPath(join(dataDir, "knowledge", "ok\0.md"), undefined)).toThrow(UnappliableOpError);
    expect(() => resolveSyncPath(join(dirLink, "pwn.md"), undefined)).toThrow(UnappliableOpError);
    expect(() => resolveSyncPath(undefined, "knowledge/evil-dir/pwn.md")).toThrow(UnappliableOpError);
  });

  it("applyRemoteOp blocks file.create through a directory symlink or dangling symlink", async () => {
    const secretPath = join(outsideDir, "secret.md");
    writeFileSync(secretPath, "original", "utf8");
    const dirLink = join(dataDir, "knowledge", "dir-link");
    symlinkSync(outsideDir, dirLink);
    const danglingLink = join(dataDir, "knowledge", "dangling.md");
    const danglingTarget = join(outsideDir, "should-not-exist.md");
    symlinkSync(danglingTarget, danglingLink);

    const createViaDir: Op = {
      gid: "10@peer1",
      kind: "file.create",
      origin: "peer1",
      base_version: null,
      payload: {
        path: join(dirLink, "secret.md"),
        rel_path: "knowledge/dir-link/secret.md",
        title: "evil",
        content: "pwned",
      },
      created_at: Date.now(),
    };
    await expect(applyRemoteOp(createViaDir)).rejects.toThrow(UnappliableOpError);
    expect(readFileSync(secretPath, "utf8")).toBe("original");

    const createViaDangling: Op = {
      gid: "11@peer1",
      kind: "file.create",
      origin: "peer1",
      base_version: null,
      payload: {
        path: danglingLink,
        rel_path: "knowledge/dangling.md",
        title: "evil",
        content: "pwned",
      },
      created_at: Date.now(),
    };
    await expect(applyRemoteOp(createViaDangling)).rejects.toThrow(UnappliableOpError);
    expect(existsSync(danglingTarget)).toBe(false);
  });

  it("applyRemoteOp blocks file.update without payload.path when DB row points through a symlink", async () => {
    const secretPath = join(outsideDir, "existing.md");
    writeFileSync(secretPath, "untouched", "utf8");
    const fileLink = join(dataDir, "knowledge", "sym.md");
    symlinkSync(secretPath, fileLink);

    const db = getDatabase();
    db.prepare(
      "INSERT INTO files (path, title, project_id, storage_type, content_hash, content, gid) VALUES (?, ?, NULL, 'local', 'h', 'old', ?)",
    ).run(fileLink, "sym", "12@peer1");

    const updateOp: Op = {
      gid: "12@peer1",
      kind: "file.update",
      origin: "peer1",
      base_version: 1,
      payload: { content: "overwritten" },
      created_at: Date.now(),
    };
    await expect(applyRemoteOp(updateOp)).rejects.toThrow(UnappliableOpError);
    expect(readFileSync(secretPath, "utf8")).toBe("untouched");
  });

  it("applyRemoteOp blocks file.move and folder.delete targeting symlinks", async () => {
    const secretPath = join(outsideDir, "keep.md");
    writeFileSync(secretPath, "keep", "utf8");
    const dirLink = join(dataDir, "knowledge", "linked-folder");
    symlinkSync(outsideDir, dirLink);

    const db = getDatabase();
    const realSrc = join(dataDir, "knowledge", "real.md");
    writeFileSync(realSrc, "real", "utf8");
    db.prepare(
      "INSERT INTO files (path, title, project_id, storage_type, content_hash, content, gid) VALUES (?, ?, NULL, 'local', 'h', 'real', ?)",
    ).run(realSrc, "real", "13@peer1");

    const moveOp: Op = {
      gid: "13@peer1",
      kind: "file.move",
      origin: "peer1",
      base_version: 1,
      payload: {
        from: realSrc,
        rel_from: "knowledge/real.md",
        to: join(dirLink, "keep.md"),
        rel_to: "knowledge/linked-folder/keep.md",
      },
      created_at: Date.now(),
    };
    await expect(applyRemoteOp(moveOp)).rejects.toThrow(UnappliableOpError);
    expect(readFileSync(secretPath, "utf8")).toBe("keep");

    const rmFolderOp: Op = {
      gid: "14@peer1",
      kind: "folder.delete",
      origin: "peer1",
      base_version: 0,
      payload: {
        path: dirLink,
        rel_path: "knowledge/linked-folder",
      },
      created_at: Date.now(),
    };
    await expect(applyRemoteOp(rmFolderOp)).rejects.toThrow(UnappliableOpError);
    expect(existsSync(secretPath)).toBe(true);
  });
});

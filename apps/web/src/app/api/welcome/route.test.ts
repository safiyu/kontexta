import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addTags,
  closeDatabase,
  createFile,
  registerProject,
  resetDataDirCache,
} from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { GET } from "./route";

let tmpDir: string;
let savedDataDir: string | undefined;

beforeEach(() => {
  savedDataDir = process.env.KONTEXTA_DATA_DIR;
  tmpDir = mkdtempSync(join(tmpdir(), "kxta-welcome-api-test-"));
  closeDatabase();
  process.env.KONTEXTA_DATA_DIR = tmpDir;
  resetDataDirCache();
  ensureDbInitialized();
});

afterEach(() => {
  closeDatabase();
  if (savedDataDir === undefined) delete process.env.KONTEXTA_DATA_DIR;
  else process.env.KONTEXTA_DATA_DIR = savedDataDir;
  resetDataDirCache();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("GET /api/welcome", () => {
  it("returns vault statistics spanning KB files, disk reference project files, DB size, and open actions", async () => {
    const projectDir = join(tmpDir, "repo-alpha");
    mkdirSync(projectDir, { recursive: true });
    const project = registerProject("Repo Alpha", projectDir, "Sample project");

    const kbBody = "# Notes\n\n- [ ] Ship welcome stats @safiyu\nOPEN QUESTION: Release today?\n";
    const kbFile = await createFile({
      title: "release-notes",
      content: kbBody,
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir: tmpDir,
    });
    addTags(kbFile.id, ["release"]);

    const projectBody = "Project reference guide ".repeat(30);
    await createFile({
      title: "README",
      content: projectBody,
      destination: "project",
      projectId: project.id,
      dataDir: tmpDir,
    });

    const res = await GET(new NextRequest("http://localhost/api/welcome"));
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.stats).toBeDefined();
    expect(body.stats.total_files).toBeGreaterThanOrEqual(2);
    expect(body.stats.kb_files).toBeGreaterThanOrEqual(1);
    expect(body.stats.project_files).toBeGreaterThanOrEqual(1);
    expect(body.stats.project_count).toBe(1);
    expect(body.stats.tag_count).toBeGreaterThanOrEqual(1);
    expect(body.stats.total_content_bytes).toBeGreaterThanOrEqual(
      Buffer.byteLength(kbBody, "utf8") + Buffer.byteLength(projectBody, "utf8"),
    );
    expect(body.stats.est_tokens).toBeGreaterThan(0);
    expect(body.stats.db_size_bytes).toBeGreaterThan(0);
    expect(body.stats.open_actions).toBeGreaterThanOrEqual(1);
    expect(body.stats.open_questions).toBeGreaterThanOrEqual(1);
    expect(body.stats.open_total).toBeGreaterThanOrEqual(2);
  });
});

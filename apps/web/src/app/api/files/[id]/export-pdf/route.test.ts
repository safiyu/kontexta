import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, resetDataDirCache, createFile } from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { GET, POST } from "./route";

let tmpDir: string;
let savedDataDir: string | undefined;

beforeEach(() => {
  savedDataDir = process.env.KONTEXTA_DATA_DIR;
  tmpDir = mkdtempSync(join(tmpdir(), "kxta-export-pdf-test-"));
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

describe("/api/files/[id]/export-pdf", () => {
  it("exports markdown via GET and supports POST with theme + mermaidImages", async () => {
    const file = await createFile({
      title: "spec",
      content: "# Architecture\n\n> [!NOTE]\n> Important note.\n\n| A | B |\n| - | - |\n| 1 | 2 |\n",
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir: tmpDir,
    });

    const getReq = new NextRequest(`http://localhost/api/files/${file.id}/export-pdf?theme=light`);
    const getRes = await GET(getReq, { params: Promise.resolve({ id: String(file.id) }) });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-type")).toBe("application/pdf");
    const getBuf = Buffer.from(await getRes.arrayBuffer());
    expect(getBuf.toString("latin1", 0, 5)).toBe("%PDF-");

    const postReq = new NextRequest(`http://localhost/api/files/${file.id}/export-pdf`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        theme: "dark",
        mermaidImages: {
          "0": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        },
      }),
    });
    const postRes = await POST(postReq, { params: Promise.resolve({ id: String(file.id) }) });
    expect(postRes.status).toBe(200);
    const postBuf = Buffer.from(await postRes.arrayBuffer());
    expect(postBuf.toString("latin1", 0, 5)).toBe("%PDF-");
  });

  it("handles standalone .mmd files cleanly", async () => {
    const file = await createFile({
      title: "flow",
      content: "flowchart LR\n  Client --> Server",
      destination: "knowledge",
      folder: "mermaid",
      format: "mmd",
      dataDir: tmpDir,
    });

    const req = new NextRequest(`http://localhost/api/files/${file.id}/export-pdf`);
    const res = await GET(req, { params: Promise.resolve({ id: String(file.id) }) });
    expect(res.status).toBe(200);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.toString("latin1", 0, 5)).toBe("%PDF-");
  });
});

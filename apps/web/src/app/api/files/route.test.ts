import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { ensureDbInitialized } from "@/lib/db-init";
import { createFile, getDataDir, getDatabase, estimateTokensFromString } from "kxta-core";

describe("GET /api/files metadata-only listing", () => {
  it("keeps size_bytes/est_tokens identical to the full-content computation (ASCII and multi-byte) and omits bodies", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();

    const ascii = await createFile({
      title: "Ascii Sizing",
      content: "plain ascii body ".repeat(40),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    const cjk = await createFile({
      title: "Cjk Sizing",
      content: "これは日本語のテキストです。".repeat(40),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });

    const res = await GET(new NextRequest("http://localhost/api/files?project_id=none"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as any[];

    const db = getDatabase();
    for (const created of [ascii, cjk]) {
      const row = db.prepare("SELECT content FROM files WHERE id = ?").get(created.id) as {
        content: string;
      };
      const item = body.find((f) => f.id === created.id);
      expect(item).toBeTruthy();
      expect(item.size_bytes).toBe(Buffer.byteLength(row.content, "utf-8"));
      expect(item.est_tokens).toBe(estimateTokensFromString(row.content));
      expect("content" in item).toBe(false);
      expect("content_bytes" in item).toBe(false);
      expect("content_chars" in item).toBe(false);
    }

    // Multi-byte text must use the bytes/3 heuristic, not bytes/4.
    const cjkItem = body.find((f) => f.id === cjk.id);
    expect(cjkItem.est_tokens).toBe(Math.ceil(cjkItem.size_bytes / 3));
  });
});

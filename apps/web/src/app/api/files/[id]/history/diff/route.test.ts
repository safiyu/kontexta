import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";
import { ensureDbInitialized } from "@/lib/db-init";
import { createFile, getDataDir, getHistory, updateFile } from "kxta-core";

describe("GET /api/files/[id]/history/diff", () => {
  it("validates commit hash and returns a unified diff between revisions", async () => {
    ensureDbInitialized();
    const dataDir = getDataDir();

    const created = await createFile({
      title: "Diff Target",
      content: "# Title\nFirst line\n",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir,
    });
    await updateFile(created.id, "# Title\nSecond line\n", dataDir);

    const history = await getHistory(dataDir, created.path);
    expect(history.length).toBeGreaterThanOrEqual(2);
    const olderHash = history[history.length - 1].hash;

    const badRes = await GET(
      new NextRequest(`http://localhost/api/files/${created.id}/history/diff?hash=invalid!`),
      { params: Promise.resolve({ id: String(created.id) }) }
    );
    expect(badRes.status).toBe(400);

    const res = await GET(
      new NextRequest(`http://localhost/api/files/${created.id}/history/diff?hash=${olderHash}`),
      { params: Promise.resolve({ id: String(created.id) }) }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { diff: string; from: string; to: string };
    expect(body.to).toBe(olderHash);
    expect(body.diff).toContain("-Second line");
    expect(body.diff).toContain("+First line");
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, createFile, listEvents, readFile, resetDataDirCache } from "kxta-core";
import { ensureDbInitialized } from "@/lib/db-init";
import { GET } from "./route";
import { POST } from "./resolve/route";

let tmpDir: string;
let savedDataDir: string | undefined;

beforeEach(() => {
  savedDataDir = process.env.KONTEXTA_DATA_DIR;
  tmpDir = mkdtempSync(join(tmpdir(), "kxta-actions-api-test-"));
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

describe("/api/actions & /api/actions/resolve", () => {
  it("lists, counts, resolves, dismisses, promotes to calendar, and guards line conflicts", async () => {
    const file = await createFile({
      title: "API Roadmap",
      content: [
        "# API Roadmap",
        "",
        "- [ ] Add rate-limit header @safiyu due:2026-12-20 P1",
        "OPEN QUESTION: Support GraphQL subscriptions? @po",
      ].join("\n"),
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir: tmpDir,
    });

    // 1. Count endpoint
    const countRes = await GET(new NextRequest("http://localhost/api/actions?count=1"));
    expect(countRes.status).toBe(200);
    expect(await countRes.json()).toEqual({
      open_total: 2,
      open_actions: 1,
      open_questions: 1,
    });

    // 2. List endpoint
    const listRes = await GET(new NextRequest("http://localhost/api/actions"));
    expect(listRes.status).toBe(200);
    const listed = await listRes.json();
    expect(listed.items).toHaveLength(2);

    const task = listed.items.find((i: any) => i.kind === "action");
    const question = listed.items.find((i: any) => i.kind === "question");

    // 3. Complete + reopen
    const completeRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "complete",
          file_id: task.file_id,
          line: task.line,
          line_hash: task.line_hash,
        }),
      }),
    );
    expect(completeRes.status).toBe(200);
    const completed = await completeRes.json();
    expect(readFile(file.id).content).toContain("- [x] Add rate-limit header");

    const reopenRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "reopen",
          file_id: task.file_id,
          line: completed.line,
          line_hash: completed.new_line_hash,
        }),
      }),
    );
    expect(reopenRes.status).toBe(200);
    expect(readFile(file.id).content).toContain("- [ ] Add rate-limit header");

    // 4. Stale hash -> 409 Conflict
    const conflictRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "complete",
          file_id: task.file_id,
          line: task.line,
          line_hash: "stalehash000",
        }),
      }),
    );
    expect(conflictRes.status).toBe(409);

    // 5. Answer open question
    const answerRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "answer",
          file_id: question.file_id,
          line: question.line,
          line_hash: question.line_hash,
          answer: "Deferred until v9",
        }),
      }),
    );
    expect(answerRes.status).toBe(200);
    expect(readFile(file.id).content).toContain("— Resolved: Deferred until v9");

    // 6. Dismiss & undismiss
    const dismissRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "dismiss",
          item_key: task.item_key,
          reason: "Waiting on vendor",
        }),
      }),
    );
    expect(dismissRes.status).toBe(200);
    const afterDismissCount = await (
      await GET(new NextRequest("http://localhost/api/actions?count=1"))
    ).json();
    expect(afterDismissCount.open_total).toBe(0);

    const undismissRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "undismiss",
          item_key: task.item_key,
        }),
      }),
    );
    expect(undismissRes.status).toBe(200);

    // 7. Promote to calendar (auto-creates "Action Items" entity when none passed)
    const promoteRes = await POST(
      new NextRequest("http://localhost/api/actions/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          operation: "promote_calendar",
          title: "Add rate-limit header",
          starts_at: "2026-12-20T09:00:00Z",
          ends_at: "2026-12-20T10:00:00Z",
          notes: `Source: ${file.path}:${task.line} (#${file.id})`,
        }),
      }),
    );
    expect(promoteRes.status).toBe(201);
    const promoted = await promoteRes.json();
    expect(promoted.entity.name).toBe("Action Items");
    expect(listEvents({ entity_id: promoted.entity.id })).toHaveLength(1);
  });
});

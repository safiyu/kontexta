import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ActionLineConflictError,
  closeDatabase,
  createDatabase,
  createFile,
  dismissHarvestedAction,
  discoverFiles,
  getOpenActionsCount,
  harvestActions,
  listActionDismissals,
  parseMarkdownActions,
  readFile,
  registerProject,
  resolveHarvestedAction,
  undismissHarvestedAction,
  updateFile,
  addTags,
  clearParsedActionsCache,
} from "../src/index.js";

describe("parseMarkdownActions", () => {
  it("extracts checkboxes, explicit markers, and Open Questions bullets while ignoring frontmatter and fenced code", () => {
    const md = `---
title: Release Checklist
todo: ignored frontmatter
---

# Release Plan

- [ ] Verify DB migration @Safiyu due:2026-12-10 P0
- [x] Bump package version
- [ ] OPEN QUESTION: Which region gets canary first? @alex

TODO: Update deployment docs [high]
Email ops@example.com for whitelist (should not become an @owner)

\`\`\`markdown
- [ ] Inside code fence must be ignored
TODO: Also ignored inside fence
\`\`\`

~~~md
OPEN QUESTION: Ignored tilde fence?
~~~

## Open Questions

- Should we keep legacy TLS 1.1 enabled? @devops
- Rollback timeout window? — Resolved: Keep 15 minutes

## Normal Notes

- Regular bullet not harvested
`;

    const items = parseMarkdownActions(md);
    expect(items).toHaveLength(6);

    expect(items[0]).toMatchObject({
      kind: "action",
      status: "open",
      source: "checkbox",
      section: "Release Plan",
      owners: ["safiyu"],
      due_date: "2026-12-10",
      priority: "p0",
    });

    expect(items[1]).toMatchObject({
      kind: "action",
      status: "done",
      source: "checkbox",
    });

    expect(items[2]).toMatchObject({
      kind: "question",
      status: "open",
      source: "checkbox",
      marker: "OPEN QUESTION",
      owners: ["alex"],
    });

    expect(items[3]).toMatchObject({
      kind: "action",
      status: "open",
      source: "marker",
      marker: "TODO",
      priority: "high",
    });

    expect(items[4]).toMatchObject({
      kind: "question",
      status: "open",
      source: "section",
      section: "Open Questions",
      owners: ["devops"],
    });

    expect(items[5]).toMatchObject({
      kind: "question",
      status: "done",
      source: "section",
    });
  });
});

describe("harvestActions, resolveHarvestedAction, and dismissals", () => {
  let testDir: string;

  beforeEach(() => {
    testDir = mkdtempSync(join(tmpdir(), "kxta-actions-test-"));
    createDatabase(join(testDir, "test.db"));
  });

  afterEach(() => {
    closeDatabase();
    rmSync(testDir, { recursive: true, force: true });
  });

  it("scans KB and project markdown files, filters by project/owner/tag/kind, and resolves lines safely", async () => {
    const projectDir = join(testDir, "payments-api");
    mkdirSync(projectDir, { recursive: true });
    const project = registerProject("Payments API", projectDir, "Core payments");

    const kbFile = await createFile({
      title: "Architecture Spec",
      content: [
        "# Architecture Spec",
        "",
        "- [ ] Rotate signing keys @alice due:2020-01-15 P1",
        "- [x] Ship OAuth callback",
        "",
        "## Open Questions",
        "",
        "- Retain idempotency keys for 24h or 72h? @bob",
      ].join("\n"),
      destination: "knowledge",
      folder: "knowledge/dictionary",
      dataDir: testDir,
    });
    addTags(kbFile.id, ["security", "payments"]);

    const projectFile = await createFile({
      title: "Sprint Notes",
      content: "TODO: Benchmark Redis latency @alice\n",
      destination: "project",
      projectId: project.id,
      dataDir: testDir,
    });

    const journalFile = await createFile({
      title: "Daily Log",
      content: "- [ ] Journal task excluded by default\n",
      destination: "knowledge",
      folder: "journal",
      dataDir: testDir,
    });
    expect(journalFile.id).toBeGreaterThan(0);

    // Default harvest excludes journal & done items
    const res = harvestActions();
    expect(res.summary.open_total).toBe(3);
    expect(res.summary.open_actions).toBe(2);
    expect(res.summary.open_questions).toBe(1);
    expect(res.summary.done_total).toBe(1);
    expect(res.summary.overdue_total).toBe(1);
    expect(res.summary.attention_total).toBe(1);
    expect(res.items).toHaveLength(3);
    expect(res.items[0].is_overdue).toBe(true);

    // Lightweight counter matches summary
    expect(getOpenActionsCount()).toEqual({
      open_total: 3,
      open_actions: 2,
      open_questions: 1,
    });

    // Include journal adds the journal checkbox
    const withJournal = harvestActions({ include_journal: true });
    expect(withJournal.summary.open_total).toBe(4);

    // Owner, project, and tag filtering
    expect(harvestActions({ owner: "@alice" }).items).toHaveLength(2);
    expect(harvestActions({ project_id: project.id }).items).toHaveLength(1);
    expect(harvestActions({ project_id: null, tag: "security" }).items).toHaveLength(2);
    expect(harvestActions({ kind: "question" }).items).toHaveLength(1);

    // Complete checkbox with answer & verify persisted source markdown
    const kbTask = res.items.find((i) => i.file_id === kbFile.id && i.kind === "action")!;
    const completed = await resolveHarvestedAction({
      file_id: kbTask.file_id,
      line: kbTask.line,
      line_hash: kbTask.line_hash,
      action: "complete",
      answer: "Rotated in staging",
      dataDir: testDir,
    });
    expect(completed.updated).toBe(true);
    expect(readFile(kbFile.id).content).toContain(
      "- [x] Rotate signing keys @alice due:2020-01-15 P1 — Resolved: Rotated in staging",
    );

    // Reopen strips checkbox + resolution suffix
    const reopened = await resolveHarvestedAction({
      file_id: kbTask.file_id,
      line: completed.line,
      line_hash: completed.new_line_hash,
      action: "reopen",
      dataDir: testDir,
    });
    expect(reopened.new_line).toBe("- [ ] Rotate signing keys @alice due:2020-01-15 P1");

    // Answer a section bullet question directly in place
    const question = res.items.find((i) => i.kind === "question")!;
    const answeredQ = await resolveHarvestedAction({
      file_id: question.file_id,
      line: question.line,
      line_hash: question.line_hash,
      action: "answer",
      answer: "72h retention approved",
      dataDir: testDir,
    });
    expect(answeredQ.new_line).toContain("— Resolved: 72h retention approved");
    expect(harvestActions().summary.open_questions).toBe(0);

    // Conflict guard rejects stale hash
    await expect(
      resolveHarvestedAction({
        file_id: projectFile.id,
        line: 1,
        line_hash: "deadbeef0000",
        action: "complete",
        dataDir: testDir,
      }),
    ).rejects.toBeInstanceOf(ActionLineConflictError);

    // Dismiss & undismiss lifecycle
    const remainingProj = harvestActions({ project_id: project.id }).items[0];
    dismissHarvestedAction(remainingProj.item_key, "Deferred to Q2");
    expect(listActionDismissals()).toHaveLength(1);
    expect(harvestActions({ project_id: project.id }).items).toHaveLength(0);
    expect(harvestActions({ project_id: project.id, status: "dismissed" }).items).toHaveLength(1);

    expect(undismissHarvestedAction(remainingProj.item_key)).toBe(true);
    expect(harvestActions({ project_id: project.id }).items).toHaveLength(1);
  });

  it("refreshes local KB cache on content_hash change and always reflects live disk edits on project reference files", async () => {
    clearParsedActionsCache();
    const kb = await createFile({
      title: "KB Action Cache",
      content: "- [ ] First local task",
      destination: "knowledge",
      kind: "note",
      folder: "knowledge/notes",
      dataDir: testDir,
    });
    expect(harvestActions({ project_id: null }).items.map((i) => i.text)).toContain("First local task");

    await updateFile(kb.id, "- [ ] Updated local task", testDir);
    const afterKbEdit = harvestActions({ project_id: null }).items.map((i) => i.text);
    expect(afterKbEdit).toContain("Updated local task");
    expect(afterKbEdit).not.toContain("First local task");

    const projDir = join(testDir, "proj-live");
    mkdirSync(projDir, { recursive: true });
    const projMd = join(projDir, "tasks.md");
    writeFileSync(projMd, "- [ ] Disk task v1\n");
    const project = registerProject("proj-live", projDir, "Live disk test");
    discoverFiles(project.id, testDir);

    expect(harvestActions({ project_id: project.id }).items.map((i) => i.text)).toEqual(["Disk task v1"]);

    // Modify directly on disk without re-indexing: reference files must bypass any hash cache.
    writeFileSync(projMd, "- [x] Disk task v1\n- [ ] Disk task v2\n");
    const afterDiskEdit = harvestActions({ project_id: project.id });
    expect(afterDiskEdit.items.filter((i) => i.status === "open").map((i) => i.text)).toEqual(["Disk task v2"]);
  });
});

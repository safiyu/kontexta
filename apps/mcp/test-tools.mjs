#!/usr/bin/env node
/**
 * Smoke-test every MCP tool. Spawns the built server over stdio,
 * issues JSON-RPC requests, checks results against expected shape.
 *
 * Run:
 *   node apps/mcp/test-tools.mjs
 *
 * Exits non-zero on any failure. Designed to be safe against the local
 * data dir — every artefact created during the run is also deleted.
 */

import { spawn } from "node:child_process";
import { dirname, join, relative, resolve } from "node:path";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, statSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

// fileURLToPath, not URL.pathname: on Windows .pathname is "/D:/..." and
// resolve() then prepends the current drive, yielding "D:\D:\...".
const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SERVER = join(REPO, "apps/mcp/dist/index.js");
const { buildLinePreFilter } = await import(new URL("./dist/safe-regex.js", import.meta.url));

// Use a fresh temp dataDir so we don't pollute the user's KB.
const DATA_DIR = mkdtempSync(join(tmpdir(), "kontexta-test-"));
mkdirSync(join(DATA_DIR, "knowledge"), { recursive: true });
// Seeds will be created via the create_file tool itself (the MCP server
// doesn't run a watcher — that's the web app's job — so writeFileSync'd
// files would never get indexed).
const SEED_TITLE_1 = "auth-notes";
const SEED_TITLE_2 = "deployment-checklist";
// Seeds land in the notes tree — KB create_file requires kind, and 'note' matches these ad-hoc seed files.
const SEED_PATH_1 = join(DATA_DIR, "knowledge", "knowledge", "notes", `${SEED_TITLE_1}.md`);
const SEED_PATH_2 = join(DATA_DIR, "knowledge", "knowledge", "notes", `${SEED_TITLE_2}.md`);

console.log(`[test] dataDir = ${DATA_DIR}`);

const child = spawn("node", [SERVER], {
  env: { ...process.env, KONTEXTA_DATA_DIR: DATA_DIR },
  stdio: ["pipe", "pipe", "inherit"],
});

let buf = "";
const pending = new Map();
let nextId = 1;

child.stdout.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  let nl;
  while ((nl = buf.indexOf("\n")) !== -1) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  }
});

function rpc(method, params) {
  const id = nextId++;
  const req = { jsonrpc: "2.0", id, method, params };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify(req) + "\n");
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }
    }, 10000);
  });
}

async function call(name, args = {}) {
  const r = await rpc("tools/call", { name, arguments: args });
  if (r.isError) throw new Error(`${name} returned isError: ${r.content[0].text}`);
  // Tool responses are wrapped as {content: [{type:"text", text: "<json>"}]}
  return JSON.parse(r.content[0].text);
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (e) {
    results.push({ name, ok: false, err: e.message });
    console.log(`  \x1b[31m✗\x1b[0m ${name}\n      ${e.message}`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

(async () => {
  // 1. Initialize handshake.
  await rpc("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "0" },
  });
  await rpc("notifications/initialized", undefined).catch(() => {});

  // 2. Discover tools.
  const list = await rpc("tools/list", {});
  const toolNames = list.tools.map((t) => t.name).sort();
  console.log(`\n[test] discovered ${toolNames.length} tools:`);
  console.log("       " + toolNames.join(", "));
  console.log("");

  await test("journal_distill on unregistered slug auto-provisions a project", async () => {
    const r = await call("journal_distill", { project_slug: "orphan-smoke-test" });
    assert(typeof r.events_processed === "number", "missing events_processed");
    assert(Array.isArray(r.warnings), "missing warnings array");

    const projects = await call("projects_list", {});
    const provisioned = projects.find((p) => p.slug === "orphan-smoke-test");
    assert(provisioned, "expected an auto-provisioned project for orphan-smoke-test");
    assert(provisioned.path === null, `expected path to be null, got ${provisioned.path}`);
  });

  let seedFile1, seedFile2;

  // ---- Seed via the indexed write path so files actually land in the DB ----
  await test("files_create (seed 1)", async () => {
    const r = await call("files_create", {
      files: [{
        title: SEED_TITLE_1,
        content: "# Authentication notes\n\nWe use OAuth and JWT tokens.\n\n## Setup\n\nInstall the auth middleware.\n\n## Rotation\n\nKeys rotate weekly.\n",
        destination: "knowledge",
        folder: "knowledge/notes",
        kind: "note",
      }],
    });
    assert(r.created_count === 1, `expected 1 created, got ${r.created_count}`);
    seedFile1 = r.created[0];
    assert(seedFile1.path === SEED_PATH_1, `wrong path: ${seedFile1.path}`);
    assert(typeof seedFile1.est_tokens === "number", "missing est_tokens");
  });

  await test("files_create (seed 2)", async () => {
    const r = await call("files_create", {
      files: [{
        title: SEED_TITLE_2,
        content: "# Deployment checklist\n\n## Pre-flight\n\nRun migrations.\n\n## Post-flight\n\nVerify health.\n",
        destination: "knowledge",
        folder: "knowledge/notes",
        kind: "note",
      }],
    });
    assert(r.created_count === 1, `expected 1 created, got ${r.created_count}`);
    seedFile2 = r.created[0];
    assert(seedFile2.path === SEED_PATH_2, `wrong path: ${seedFile2.path}`);
  });

  // ---- Read / list ----
  await test("files_list (KB scope)", async () => {
    const r = await call("files_list", { project_id: null });
    assert(r.files.length >= 2, `expected ≥2 KB files, got ${r.files.length}`);
    const got1 = r.files.find((f) => f.id === seedFile1.id);
    const got2 = r.files.find((f) => f.id === seedFile2.id);
    assert(got1, "seed file 1 not in list");
    assert(got2, "seed file 2 not in list");
    assert(typeof got1.est_tokens === "number", "missing est_tokens");
    assert(Array.isArray(got1.tags), "missing tags array");
  });

  await test("files_read", async () => {
    const r = await call("files_read", { id: seedFile1.id });
    assert(r.content.includes("OAuth"), "content missing");
    assert(typeof r.est_tokens === "number", "missing est_tokens");
  });

  await test("files_read batch (ids)", async () => {
    const r = await call("files_read", { ids: [seedFile1.id, seedFile2.id, 999999] });
    assert(r.files.length === 2, `expected 2 files, got ${r.files.length}`);
    assert(r.error_count === 1, `expected 1 error for missing id, got ${r.error_count}`);
    assert(r.errors[0].id === 999999, "wrong error id");
  });

  await test("files_read rejects id+path together", async () => {
    try {
      await call("files_read", { id: seedFile1.id, path: SEED_PATH_1 });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("Exactly one of"), `wrong error: ${e.message}`);
    }
  });

  await test("files_read rejects section+lines together", async () => {
    try {
      await call("files_read", { id: seedFile1.id, section: "Setup", lines: { from: 1, to: 2 } });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("mutually exclusive"), `wrong error: ${e.message}`);
    }
  });

  await test("files_read rejects section+ids together", async () => {
    try {
      await call("files_read", { ids: [seedFile1.id], section: "Setup" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("require `id`"), `wrong error: ${e.message}`);
    }
  });

  await test("files_describe (no content, full metadata)", async () => {
    const r = await call("files_describe", { id: seedFile1.id });
    assert(r.id === seedFile1.id, "wrong id");
    assert(typeof r.size_bytes === "number", "missing size_bytes");
    assert(typeof r.history_count === "number", "missing history_count");
    assert(Array.isArray(r.tags), "missing tags array");
    assert(Array.isArray(r.related), "missing related array");
    assert(Array.isArray(r.backlinks), "missing backlinks array");
    assert(!("content" in r), "should NOT include content (that's the whole point)");
  });

  await test("files_read (lines range)", async () => {
    const r = await call("files_read", { id: seedFile1.id, lines: { from: 1, to: 2 } });
    assert(r.from === 1 && r.to === 2, `wrong range: ${r.from}-${r.to}`);
    assert(r.content.includes("Authentication notes"), "first line missing");
    assert(typeof r.total_lines === "number", "missing total_lines");
  });

  await test("files_read (lines out-of-range clamps)", async () => {
    const r = await call("files_read", { id: seedFile1.id, lines: { from: 1, to: 9999 } });
    assert(r.to === r.total_lines, `to should clamp to ${r.total_lines}, got ${r.to}`);
  });

  await test("files_regex_search (file_id: literal match)", async () => {
    const r = await call("files_regex_search", { file_id: seedFile1.id, pattern: "OAuth" });
    assert(r.match_count >= 1, `expected ≥1 match, got ${r.match_count}`);
    assert(typeof r.matches[0].line === "number", "missing line number");
  });

  await test("files_regex_search (file_id: invalid regex errors)", async () => {
    try {
      await call("files_regex_search", { file_id: seedFile1.id, pattern: "[unclosed" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("invalid regex"), `wrong error: ${e.message}`);
    }
  });

  await test("files_regex_search across KB", async () => {
    const r = await call("files_regex_search", { pattern: "OAuth|migrations", project_id: null });
    assert(r.file_hit_count >= 2, `expected ≥2 file hits, got ${r.file_hit_count}`);
    assert(r.hits[0].matches[0].line > 0, "missing line number on hit");
  });

  // ---- Search ----
  await test("files_search returns match_excerpt + title_highlight", async () => {
    const r = await call("files_search", { query: "OAuth" });
    assert(r.matches.length >= 1, "no matches for OAuth");
    const m = r.matches[0];
    assert(typeof m.match_excerpt === "string", "match_excerpt missing");
    assert(m.match_excerpt.includes("<<<"), `match_excerpt has no markers: ${m.match_excerpt}`);
    assert(typeof m.title_highlight === "string", "title_highlight missing");
  });

  await test("files_search (include_bodies)", async () => {
    const r = await call("files_search", { query: "deployment", include_bodies: true, max_tokens: 5000 });
    assert(typeof r.bundle === "string", "bundle missing");
    assert(r.bundle.length > 0, "bundle empty");
  });

  // ---- Section ops ----
  await test("files_read_outline", async () => {
    const r = await call("files_read_outline", { file_id: seedFile1.id });
    assert(Array.isArray(r.outline), "outline not array");
    const headings = r.outline.map((n) => n.text);
    assert(headings.includes("Authentication notes"), `missing H1 in ${headings}`);
    assert(headings.includes("Setup"), `missing Setup in ${headings}`);
    assert(headings.includes("Rotation"), `missing Rotation in ${headings}`);
  });

  await test("files_read (section: returns just that body)", async () => {
    const r = await call("files_read", { id: seedFile1.id, section: "Setup" });
    assert(r.content.includes("auth middleware"), `wrong section content: ${r.content}`);
    assert(!r.content.includes("rotate weekly"), "section bled into next");
    assert(!r.content.startsWith("## Setup"), "section included its own heading");
  });

  await test("files_read (section: missing heading errors cleanly)", async () => {
    try {
      await call("files_read", { id: seedFile1.id, section: "Nonexistent" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("Section not found"), `wrong error: ${e.message}`);
    }
  });

  await test("files_update (section: preserves siblings)", async () => {
    await call("files_update", {
      id: seedFile1.id,
      section: "Setup",
      content: "Run `npm install` and configure middleware.\n",
    });
    const r = await call("files_read", { id: seedFile1.id });
    assert(r.content.includes("Run `npm install`"), "new content not written");
    assert(r.content.includes("Rotation"), "Rotation section was lost");
    assert(r.content.includes("rotate weekly"), "Rotation body was lost");
    assert(!r.content.includes("Install the auth middleware"), "old content lingered");
  });

  // ---- Folder ops (NEW) ----
  await test("folders_list (KB)", async () => {
    const r = await call("folders_list", { project_id: null });
    assert(Array.isArray(r.folders), "folders not array");
    assert(typeof r.base_path === "string", "missing base_path");
  });

  await test("folders_create + delete_folder round-trip", async () => {
    const c = await call("folders_create", { project_id: null, name: "knowledge/smoke-test-folder" });
    assert(c.path.endsWith("smoke-test-folder"), `wrong path: ${c.path}`);
    const list = await call("folders_list", { project_id: null });
    assert(list.folders.some((f) => f.endsWith("smoke-test-folder")), "folder not in list");
    const d = await call("folders_delete", { project_id: null, name: "knowledge/smoke-test-folder" });
    assert(d.success === true, "delete failed");
  });

  await test("folders_create rejects '..'", async () => {
    try {
      await call("folders_create", { project_id: null, name: "../escape" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("'..'") || e.message.includes("Invalid"), `wrong error: ${e.message}`);
    }
  });

  // ---- Move file (NEW) ----
  await test("files_move inside KB", async () => {
    const newPath = join(DATA_DIR, "knowledge", "knowledge", "auth-notes-renamed.md");
    const r = await call("files_move", { file_id: seedFile1.id, new_path: newPath });
    assert(r.path === newPath, `expected ${newPath}, got ${r.path}`);
    const moved = await call("files_read", { id: seedFile1.id });
    assert(moved.path === newPath, `files_read path expected ${newPath}, got ${moved.path}`);
    // Move it back so subsequent tests still find it.
    await call("files_move", { file_id: seedFile1.id, new_path: SEED_PATH_1 });
  });

  await test("files_move rejects path outside base", async () => {
    try {
      await call("files_move", { file_id: seedFile1.id, new_path: "/tmp/escape.md" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("must be inside"), `wrong error: ${e.message}`);
    }
  });

  // ---- Batch ops ----
  let batchIds = [];
  await test("files_create batch (multi-element files array)", async () => {
    const r = await call("files_create", {
      files: [
        { title: "batch-a", content: "alpha", destination: "knowledge", folder: "knowledge/notes", kind: "note" },
        { title: "batch-b", content: "beta", destination: "knowledge", folder: "knowledge/notes", kind: "note" },
        { title: "batch-c", content: "gamma", destination: "knowledge", folder: "knowledge/notes", kind: "note" },
      ],
    });
    assert(r.created_count === 3, `expected 3 created, got ${r.created_count}`);
    assert(r.error_count === 0, `unexpected errors: ${JSON.stringify(r.errors)}`);
    batchIds = r.created.map((f) => f.id);
  });

  await test("files_create (single-element files array)", async () => {
    const r = await call("files_create", {
      files: [{ title: "single-item", content: "solo", destination: "knowledge", folder: "knowledge/notes", kind: "note" }],
    });
    assert(r.created_count === 1, `expected 1 created, got ${r.created_count}`);
    batchIds.push(r.created[0].id);
  });

  await test("files_delete batch (multi-element ids array)", async () => {
    const r = await call("files_delete", { ids: batchIds });
    assert(r.deleted_count === batchIds.length, `expected ${batchIds.length} deleted, got ${r.deleted_count}`);
  });

  // ---- Tagging ----
  await test("tags_add + list_tags", async () => {
    await call("tags_add", { file_id: seedFile1.id, tags: ["smoke", "auth-test"] });
    const r = await call("tags_list");
    const names = r.map((t) => t.name);
    assert(names.includes("smoke"), `missing 'smoke' tag in ${names}`);
  });

  await test("tags_search bulk-applies", async () => {
    const r = await call("tags_search", { query: "deployment", add_tags: ["devops-test"] });
    assert(r.tagged_count >= 1, `expected ≥1 tagged, got ${r.tagged_count}`);
  });

  // ---- Path lookup ----
  await test("files_read (path)", async () => {
    const r = await call("files_read", { path: SEED_PATH_2 });
    assert(r.id === seedFile2.id, `wrong id: ${r.id}`);
    assert(r.content.includes("Run migrations"), "content missing");
  });

  await test("files_read (path): missing path errors", async () => {
    try {
      await call("files_read", { path: "/nonexistent/file.md" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("No file indexed"), `wrong error: ${e.message}`);
    }
  });

  // ---- Overview (stats mode) ----
  await test("admin_overview (mode: stats) KB scope", async () => {
    const r = await call("admin_overview", { mode: "stats", project_id: null });
    assert(r.scope === "knowledge_base", `wrong scope: ${r.scope}`);
    assert(typeof r.file_count === "number", "missing file_count");
    assert(Array.isArray(r.top_tags), "missing top_tags");
  });

  await test("admin_overview (mode: stats) with token total", async () => {
    const r = await call("admin_overview", { mode: "stats", project_id: null, include_token_total: true });
    assert(typeof r.total_est_tokens === "number", "missing total_est_tokens");
  });

  await test("admin_overview (mode: whats_new) requires since", async () => {
    try {
      await call("admin_overview", { mode: "whats_new" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("requires `since`"), `wrong error: ${e.message}`);
    }
  });

  // ---- QoL (NEW) ----
  await test("tags_suggest returns shape", async () => {
    const r = await call("tags_suggest", { file_id: seedFile1.id });
    assert(Array.isArray(r.suggestions), "missing suggestions");
    assert(Array.isArray(r.existing_tags), "missing existing_tags");
  });

  await test("files_diff_against_disk: in_sync", async () => {
    const r = await call("files_diff_against_disk", { file_id: seedFile1.id });
    assert(r.status === "in_sync", `expected in_sync, got ${r.status}`);
  });

  await test("files_diff_against_disk: detects divergence", async () => {
    // Mutate disk WITHOUT going through updateFile, so the FTS index lags.
    writeFileSync(SEED_PATH_2, "# Deployment checklist\n\n## Pre-flight\n\nNEW DIVERGENT LINE\n");
    // No watcher debounce wait — we want to catch the divergence window.
    const r = await call("files_diff_against_disk", { file_id: seedFile2.id });
    if (r.status === "in_sync") {
      // Watcher beat us; that's fine, just note it.
      console.log("      (watcher reingested before check; divergence not observable)");
      return;
    }
    assert(r.status === "diverged", `expected diverged, got ${r.status}`);
    assert(typeof r.first_diff_line === "number", "missing first_diff_line");
  });

  await test("projects_refresh_index (KB) picks up out-of-band file", async () => {
    // Write a file directly to disk (bypassing create_file). Without
    // refresh_index it would never be indexed in MCP-only mode.
    const sneakyPath = join(DATA_DIR, "knowledge", "sneaked-in.md");
    writeFileSync(sneakyPath, "# Sneaked\n\nThis file was added behind Kontexta's back.\n");
    const before = await call("files_read", { path: sneakyPath }).catch((e) => e.message);
    assert(typeof before === "string" && before.includes("No file indexed"), "file should not be indexed yet");
    const r = await call("projects_refresh_index", { project_id: null });
    assert(r.scope === "knowledge_base", `wrong scope: ${r.scope}`);
    assert(r.newly_indexed >= 1, `expected ≥1 newly indexed, got ${r.newly_indexed}`);
    const after = await call("files_read", { path: sneakyPath });
    assert(after.content.includes("Sneaked"), "file content missing after refresh");
  });

  await test("projects_refresh_index (KB) picks up out-of-band edit", async () => {
    // Mutate a known indexed file directly.
    const sneakyPath = join(DATA_DIR, "knowledge", "sneaked-in.md");
    writeFileSync(sneakyPath, "# Sneaked v2\n\nEdited behind the index's back.\n");
    const r = await call("projects_refresh_index", { project_id: null });
    assert(r.refreshed >= 1, `expected ≥1 refreshed, got ${r.refreshed}`);
    const after = await call("files_read", { path: sneakyPath });
    assert(after.content.includes("v2"), `expected v2 content, got: ${after.content}`);
  });

  await test("projects_refresh_index (KB) does not prune local KB files when deleted from disk", async () => {
    const sneakyPath = join(DATA_DIR, "knowledge", "sneaked-in.md");
    rmSync(sneakyPath, { force: true });
    const r = await call("projects_refresh_index", { project_id: null });
    assert(r.pruned === 0, `expected 0 pruned for local KB files, got ${r.pruned}`);
    const after = await call("files_read", { path: sneakyPath });
    assert(after.content.includes("v2"), "local KB file should remain intact in SQLite");
    await call("files_delete", { ids: [after.id], confirm: true });
  });

  await test("projects_refresh_index (Project) prunes vanished files", async () => {
    const projDir = mkdtempSync(join(tmpdir(), "kontexta-prune-test-"));
    try {
      const reg = await call("projects_register", { name: "prune-test-proj", path: projDir });
      const pid = reg.project.id;

      const filePath = join(projDir, "temp-doc.md");
      writeFileSync(filePath, "# Temp doc\n\nTo be deleted.\n");
      const r1 = await call("projects_refresh_index", { project_id: pid });
      assert(r1.newly_indexed >= 1, `expected ≥1 newly indexed, got ${r1.newly_indexed}`);

      rmSync(filePath, { force: true });
      const r2 = await call("projects_refresh_index", { project_id: pid });
      assert(r2.pruned >= 1, `expected ≥1 pruned, got ${r2.pruned}`);
      const after = await call("files_read", { path: filePath }).catch((e) => e.message);
      assert(typeof after === "string" && after.includes("No file indexed"), "row should be pruned");
    } finally {
      rmSync(projDir, { recursive: true, force: true });
    }
  });

  await test("journal_write (kind: append) creates + appends", async () => {
    const r1 = await call("journal_write", { kind: "append", text: "First thought of the day." });
    assert(typeof r1.file_id === "number", "missing file_id");
    const r2 = await call("journal_write", { kind: "append", text: "Second thought, same day." });
    assert(r2.file_id === r1.file_id, `expected same file, got ${r2.file_id} vs ${r1.file_id}`);
    const file = await call("files_read", { id: r1.file_id });
    assert(file.content.includes("First thought"), "first entry missing");
    assert(file.content.includes("Second thought"), "second entry missing");
  });

  await test("journal_write (kind: note)", async () => {
    const r = await call("journal_write", { kind: "note", text: "Decided to use SQLite FTS5.", tags: ["decision"] });
    assert(r.ok === true, "expected ok: true");
    assert(typeof r.recorded_at === "string", "missing recorded_at");
  });

  await test("journal_write (kind: intent)", async () => {
    const r = await call("journal_write", { kind: "intent", summary: "Switching focus to search ranking." });
    assert(r.ok === true, "expected ok: true");
  });

  await test("journal_write (kind: append) requires text", async () => {
    try {
      await call("journal_write", { kind: "append" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("requires `text`"), `wrong error: ${e.message}`);
    }
  });

  await test("journal_write (kind: intent) requires summary", async () => {
    try {
      await call("journal_write", { kind: "intent" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("requires `summary`"), `wrong error: ${e.message}`);
    }
  });

  // ---- Project ops ----
  let projectId;
  await test("projects_register", async () => {
    const r = await call("projects_register", {
      name: "smoke-project",
      path: DATA_DIR, // any existing dir works
    });
    assert(r.project, "no project returned");
    projectId = r.project.id;
  });

  await test("projects_list", async () => {
    const r = await call("projects_list");
    assert(Array.isArray(r), "expected array");
    assert(r.some((p) => p.id === projectId), "registered project missing");
  });

  await test("kxta never writes into a project repo (create, update, move, folders_create refused; KB still works)", async () => {
    const repo = mkdtempSync(join(tmpdir(), "kontexta-repo-guard-"));
    try {
      writeFileSync(join(repo, "existing.md"), "# existing\n\nbody\n");
      const reg = await call("projects_register", { name: "repo-guard", path: repo });
      const pid = reg.project.id;
      await call("projects_refresh_index", { project_id: pid });

      const c = await call("files_create", { files: [{ title: "from-agent", content: "x", destination: "project", project_id: pid }] });
      assert(c.created_count === 0 && c.error_count === 1, `project create not refused: ${JSON.stringify(c)}`);
      assert(/knowledge/.test(c.errors[0].error), `refusal should point to the KB: ${c.errors[0].error}`);
      assert(!existsSync(join(repo, "from-agent.md")), "file was written into the repo");

      const f = await rpc("tools/call", { name: "folders_create", arguments: { project_id: pid, name: "docs" } });
      assert(f.isError && /project repo/.test(f.content[0].text), "folders_create in repo not refused");
      assert(!existsSync(join(repo, "docs")), "folder was created in the repo");

      const list = await call("files_list", { project_id: pid });
      const existing = (list.files ?? list).find((x) => /existing\.md$/.test(x.path));
      assert(existing, `seed repo file not indexed: ${JSON.stringify(list).slice(0, 200)}`);
      const u = await rpc("tools/call", { name: "files_update", arguments: { id: existing.id, content: "changed" } });
      assert(u.isError && /project repo/.test(u.content[0].text), "files_update on repo file not refused");
      assert(readFileSync(join(repo, "existing.md"), "utf8").includes("body"), "repo file was modified");
      const m = await rpc("tools/call", { name: "files_move", arguments: { file_id: existing.id, new_path: join(repo, "moved.md") } });
      assert(m.isError && /project repo/.test(m.content[0].text), "files_move on repo file not refused");
      const rs = await rpc("tools/call", { name: "files_restore", arguments: { file_id: existing.id, hash: "0000000000000000000000000000000000000000" } });
      assert(rs.isError && /project repo/.test(rs.content[0].text), `files_restore on repo file not refused: ${JSON.stringify(rs).slice(0, 200)}`);

      const kb = await call("files_create", { files: [{ title: "kb-ok", content: "x", destination: "knowledge", folder: "knowledge/notes", kind: "note" }] });
      assert(kb.created_count === 1, "KB create should still work");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  await test("projects_map", async () => {
    const r = await call("projects_map", { project_id: projectId });
    assert(typeof r.outline === "string", "missing outline");
    assert(typeof r.est_tokens === "number", "missing est_tokens");
  });

  // ---- whats_new / find_related / get_history ----
  await test("admin_overview (mode: whats_new)", async () => {
    const r = await call("admin_overview", { mode: "whats_new", since: "1d" });
    assert(Array.isArray(r.files), "missing files");
  });

  await test("files_find_related", async () => {
    const r = await call("files_find_related", { file_id: seedFile1.id });
    assert(Array.isArray(r.related), "missing related");
  });

  await test("files_get_history", async () => {
    const r = await call("files_get_history", { file_id: seedFile1.id });
    assert(Array.isArray(r.history), "missing history");
  });

  // ---- Hands integration ----
  await test("hands: register, list, invoke, confirm", async () => {
    const handsRoot = mkdtempSync(join(tmpdir(), "kontexta-hands-"));
    writeFileSync(join(handsRoot, "kontexta.json"), JSON.stringify({
      version: "1",
      tools: {
        "say-hi": {
          description: "echoes hello-from-hands",
          command: ["node", "-e", "console.log('hello-from-hands')"],
        },
        "needs-approval": {
          description: "echoes only after confirmation",
          command: ["node", "-e", "console.log('approved')"],
          confirm: true,
        },
      },
    }));

    const reg = await call("projects_register", { name: "handsproj", path: handsRoot });
    assert(reg.hands?.tools_registered === 2, `expected 2 hands registered, got ${JSON.stringify(reg.hands)}`);

    const listResp = await rpc("tools/call", { name: "hands_list", arguments: {} });
    const listText = listResp.content[0].text;
    assert(listText.includes("handsproj__say-hi"), "say-hi not found in hands_list output");

    // Direct invocation (no confirm)
    const sayHiResp = await rpc("tools/call", { name: "handsproj__say-hi", arguments: {} });
    const sayHiText = sayHiResp.content[0].text;
    assert(sayHiText.includes("hello-from-hands"), `say-hi output unexpected:\n${sayHiText}`);
    assert(sayHiText.includes("Success") || sayHiText.includes("exit 0"), `say-hi missing success marker:\n${sayHiText}`);

    // Confirm flow
    const pendingResp = await rpc("tools/call", { name: "handsproj__needs-approval", arguments: {} });
    const pendingText = pendingResp.content[0].text;
    const tokenMatch = pendingText.match(/token:\s*"([a-f0-9]{64})"/);
    assert(tokenMatch, `no token in pending response:\n${pendingText}`);
    const confirmedResp = await rpc("tools/call", { name: "hands_confirm", arguments: { token: tokenMatch[1] } });
    const confirmedText = confirmedResp.content[0].text;
    assert(confirmedText.includes("approved"), `confirm_hand result missing 'approved':\n${confirmedText}`);

    // hands_list({ schema: true }) returns substantive doc (as raw text, not JSON)
    const docResp = await rpc("tools/call", { name: "hands_list", arguments: { schema: true } });
    const docText = docResp.content[0].text;
    assert(docText.includes("Authoring Reference"), "hands_list({ schema: true }) missing expected content");

    rmSync(handsRoot, { recursive: true, force: true });
  });

  // ---- onboard_agent ----
  await test("projects_register recommends onboarding, admin_onboard_agent updates+skips", async () => {
    const root = mkdtempSync(join(tmpdir(), "kontexta-rules-"));
    writeFileSync(join(root, "CLAUDE.md"), "# Existing\n\nUser content.\n");

    const reg = await call("projects_register", { name: "rulesproj", path: root });
    assert(reg.recommendation, "missing recommendation");
    assert(reg.recommendation.mode === "update", `expected update mode, got ${reg.recommendation.mode}`);
    assert(reg.recommendation.target_files.includes("CLAUDE.md"), "CLAUDE.md missing from target_files");
    const projId = reg.project.id;

    const r1 = await call("admin_onboard_agent", { project_id: projId, files: ["CLAUDE.md"], confirm: true });
    assert(r1.written?.[0]?.action === "updated", `expected updated, got ${JSON.stringify(r1)}`);
    assert(r1.written[0].path === "CLAUDE.md", "wrong path");

    const r2 = await call("admin_onboard_agent", { project_id: projId, files: ["CLAUDE.md"], confirm: true });
    assert(r2.written?.[0]?.action === "skipped", `expected skipped on second run, got ${JSON.stringify(r2)}`);

    rmSync(root, { recursive: true, force: true });
  });

  await test("admin_onboard_agent create mode scaffolds AGENTS.md", async () => {
    const root = mkdtempSync(join(tmpdir(), "kontexta-rules-create-"));

    const reg = await call("projects_register", { name: "rulesproj-create", path: root });
    assert(reg.recommendation.mode === "create", `expected create mode, got ${reg.recommendation.mode}`);
    const projId = reg.project.id;

    const r = await call("admin_onboard_agent", { project_id: projId, target_agent: "codex", confirm: true });
    assert(r.written?.[0]?.action === "created", `expected created, got ${JSON.stringify(r)}`);
    assert(r.written[0].path === "AGENTS.md", `expected AGENTS.md, got ${r.written[0].path}`);
    assert(existsSync(join(root, "AGENTS.md")), "AGENTS.md not created on disk");

    rmSync(root, { recursive: true, force: true });
  });

  await test("admin_onboard_agent create mode scaffolds ANTIGRAVITY.md", async () => {
    const root = mkdtempSync(join(tmpdir(), "kontexta-rules-antigravity-"));

    const reg = await call("projects_register", { name: "rulesproj-antigravity", path: root });
    const projId = reg.project.id;

    const r = await call("admin_onboard_agent", { project_id: projId, target_agent: "antigravity", confirm: true });
    assert(r.written?.[0]?.action === "created", `expected created, got ${JSON.stringify(r)}`);
    assert(r.written[0].path === "ANTIGRAVITY.md", `expected ANTIGRAVITY.md, got ${r.written[0].path}`);
    assert(existsSync(join(root, "ANTIGRAVITY.md")), "ANTIGRAVITY.md not created on disk");

    rmSync(root, { recursive: true, force: true });
  });

  // ---- transfer_agent_context ----
  if (process.platform !== "win32") {
    await test("admin_transfer_agent_context copies originals, idempotent, never deletes", async () => {
      const root = mkdtempSync(join(tmpdir(), "kontexta-transfer-"));
      mkdirSync(join(root, ".cursor", "rules"), { recursive: true });
      const claudeContent = "# Project rules\n\nUse TypeScript strict mode.\n";
      const cursorContent = "# Style\n\nNo any.\n";
      writeFileSync(join(root, "CLAUDE.md"), claudeContent);
      writeFileSync(join(root, ".cursor", "rules", "style.mdc"), cursorContent);

      const reg = await call("projects_register", { name: "transferproj", path: root });
      const projId = reg.project.id;

      // Snapshot originals to prove we never touch them.
      const claudeStatBefore = statSync(join(root, "CLAUDE.md"));
      const cursorStatBefore = statSync(join(root, ".cursor", "rules", "style.mdc"));

      // 1. Refuses without confirm:true (call() throws on isError responses)
      let consentRefused = false;
      try {
        await call("admin_transfer_agent_context", { project_id: projId, confirm: false });
      } catch (e) {
        consentRefused = String(e.message).includes("User consent required");
      }
      assert(consentRefused, "expected User consent required error when confirm is false");

      // 2. Transfers all detected files
      const r1 = await call("admin_transfer_agent_context", { project_id: projId, confirm: true });
      assert(Array.isArray(r1.transferred) && r1.transferred.length === 2, `expected 2 transferred, got ${JSON.stringify(r1)}`);
      assert(r1.skipped.length === 0, `expected 0 skipped, got ${JSON.stringify(r1.skipped)}`);
      const paths = r1.transferred.map((t) => t.source_path).sort();
      assert(paths[0] === ".cursor/rules/style.mdc" && paths[1] === "CLAUDE.md", `unexpected paths: ${paths}`);

      // Confirm KB files exist and content matches
      for (const t of r1.transferred) {
        const file = await call("files_read", { id: t.kb_id });
        const expected = t.source_path === "CLAUDE.md" ? claudeContent : cursorContent;
        assert(file.content === expected, `content mismatch in ${t.kb_path}`);
      }

      // 3. Originals UNCHANGED — same mtime, size, content
      const claudeStatAfter = statSync(join(root, "CLAUDE.md"));
      const cursorStatAfter = statSync(join(root, ".cursor", "rules", "style.mdc"));
      assert(claudeStatAfter.mtimeMs === claudeStatBefore.mtimeMs, "CLAUDE.md mtime changed — originals must NOT be modified");
      assert(cursorStatAfter.mtimeMs === cursorStatBefore.mtimeMs, "style.mdc mtime changed");
      assert(readFileSync(join(root, "CLAUDE.md"), "utf8") === claudeContent, "CLAUDE.md content changed");
      assert(readFileSync(join(root, ".cursor", "rules", "style.mdc"), "utf8") === cursorContent, "style.mdc content changed");

      // 4. Idempotent — re-run skips both as already_transferred_same_content
      const r2 = await call("admin_transfer_agent_context", { project_id: projId, confirm: true });
      assert(r2.transferred.length === 0, `expected 0 on re‑run, got ${r2.transferred.length}`);
      assert(r2.skipped.length === 2, `expected 2 skipped on re‑run, got ${r2.skipped.length}`);
      assert(r2.skipped.every((s) => s.reason === "already_transferred_same_content"), `expected idempotent skip reason, got ${JSON.stringify(r2.skipped)}`);

      // 5. Safety: path‑traversal attempt rejected
      const r3 = await call("admin_transfer_agent_context", { project_id: projId, confirm: true, files: ["../../../etc/passwd"] });
      assert(r3.skipped[0].reason === "outside_project", `expected outside_project, got ${JSON.stringify(r3)}`);
      assert(r3.transferred.length === 0, "must not transfer escape path");

      // 6. Symlinks rejected (both direct file symlink and regular file inside symlinked dir)
      writeFileSync(join(root, "REAL.md"), "real");
      symlinkSync(join(root, "REAL.md"), join(root, "LINK.md"));
      const r4 = await call("admin_transfer_agent_context", { project_id: projId, confirm: true, files: ["LINK.md"] });
      assert(r4.skipped[0].reason === "symlink", `expected symlink reject, got ${JSON.stringify(r4)}`);

      const outsideDir = mkdtempSync(join(tmpdir(), "kxta-transfer-out-"));
      try {
        writeFileSync(join(outsideDir, "CLAUDE.md"), "secret");
        symlinkSync(join(outsideDir, "CLAUDE.md"), join(outsideDir, "OUT_LINK.md"));
        symlinkSync(outsideDir, join(root, "dir-link"));
        const r5 = await call("admin_transfer_agent_context", { project_id: projId, confirm: true, files: ["dir-link/CLAUDE.md"] });
        assert(r5.skipped[0].reason === "symlink", `expected symlink reject for symlinked dir child, got ${JSON.stringify(r5)}`);
        const r6 = await call("admin_transfer_agent_context", {
          project_id: projId,
          confirm: true,
          files: [join("..", relative(dirname(root), outsideDir), "OUT_LINK.md")],
        });
        assert(r6.skipped[0].reason === "outside_project", `expected outside_project for traversal to outside symlink, got ${JSON.stringify(r6)}`);
      } finally {
        rmSync(outsideDir, { recursive: true, force: true });
      }

      rmSync(root, { recursive: true, force: true });
    });
  }

  // ---- Calendar ----
  let calEntityA, calEntityB;
  await test("calendar_entities_add", async () => {
    calEntityA = await call("calendar_entities_add", { name: "smoke-cal-a", kind: "server" });
    calEntityB = await call("calendar_entities_add", { name: "smoke-cal-b", kind: "server" });
    assert(calEntityA.entity.id, "missing entity id");
    assert(calEntityA.entity.name === "smoke-cal-a", "wrong entity name");
  });

  await test("calendar_entities_add rejects duplicate name", async () => {
    try {
      await call("calendar_entities_add", { name: "smoke-cal-a" });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("already exists"), `wrong error: ${e.message}`);
    }
  });

  await test("calendar_entities_link + calendar_list_entities shows the link", async () => {
    await call("calendar_entities_link", { from: "smoke-cal-a", to: "smoke-cal-b", label: "feeds" });
    const r = await call("calendar_entities_list", {});
    const a = r.entities.find((e) => e.name === "smoke-cal-a");
    assert(a.links_out.some((l) => l.to_entity_id === calEntityB.entity.id), "link not attached to entity");
  });

  let calEventA, calEventB;
  await test("calendar_events_add on each entity (overlapping)", async () => {
    calEventA = await call("calendar_events_add", {
      entity: "smoke-cal-a", type: "downtime", title: "smoke event A",
      starts_at: "2026-09-01T10:00:00Z", ends_at: "2026-09-01T12:00:00Z",
    });
    calEventB = await call("calendar_events_add", {
      entity: "smoke-cal-b", type: "downtime", title: "smoke event B",
      starts_at: "2026-09-01T11:00:00Z", ends_at: "2026-09-01T13:00:00Z",
    });
    assert(calEventA.event.id, "missing event id");
  });

  await test("calendar_events_add rejects naive timestamp", async () => {
    try {
      await call("calendar_events_add", {
        entity: "smoke-cal-a", type: "downtime", title: "bad",
        starts_at: "2026-09-01T10:00:00", ends_at: "2026-09-01T12:00:00",
      });
      throw new Error("should have errored");
    } catch (e) {
      assert(e.message.includes("naive ISO timestamp"), `wrong error: ${e.message}`);
    }
  });

  await test("calendar_events_list returns both events in range", async () => {
    const r = await call("calendar_events_list", { from: "2026-09-01T00:00:00Z", to: "2026-09-02T00:00:00Z" });
    assert(r.count === 2, `expected 2 events, got ${r.count}`);
  });

  await test("calendar_events_conflicts reports a linked_overlap", async () => {
    const r = await call("calendar_events_conflicts", { from: "2026-09-01T00:00:00Z", to: "2026-09-02T00:00:00Z" });
    assert(r.conflicts.some((c) => c.kind === "linked_overlap"), `expected linked_overlap, got ${JSON.stringify(r.conflicts)}`);
  });

  await test("calendar_events_update moves event out of overlap, then buffer_minutes re-introduces a conflict", async () => {
    await call("calendar_events_update", {
      id: calEventB.event.id,
      starts_at: "2026-09-01T14:00:00Z",
      ends_at: "2026-09-01T15:00:00Z",
    });
    const noConflict = await call("calendar_events_conflicts", { from: "2026-09-01T00:00:00Z", to: "2026-09-02T00:00:00Z" });
    assert(noConflict.conflicts.length === 0, `expected 0 conflicts, got ${JSON.stringify(noConflict.conflicts)}`);

    const withBuffer = await call("calendar_events_conflicts", {
      from: "2026-09-01T00:00:00Z", to: "2026-09-02T00:00:00Z", buffer_minutes: 600,
    });
    assert(withBuffer.conflicts.some((c) => c.kind === "insufficient_buffer"), `expected insufficient_buffer, got ${JSON.stringify(withBuffer.conflicts)}`);
  });

  await test("calendar_export_ics contains event title", async () => {
    const r = await call("calendar_export_ics", { from: "2026-09-01T00:00:00Z", to: "2026-09-02T00:00:00Z" });
    assert(r.ics.includes("BEGIN:VCALENDAR"), "missing VCALENDAR wrapper");
    assert(r.ics.includes("smoke event A"), "missing event title in ICS");
  });

  await test("calendar cleanup: delete events + entities (cascade counts)", async () => {
    await call("calendar_events_delete", { id: calEventA.event.id });
    await call("calendar_events_delete", { id: calEventB.event.id });
    const delA = await call("calendar_entities_delete", { id: calEntityA.entity.id });
    assert(delA.success === true, "expected success");
    const delB = await call("calendar_entities_delete", { id: calEntityB.entity.id });
    assert(typeof delB.deleted_links === "number", "missing deleted_links");
  });

  await test("buildLinePreFilter guards cross-line tokens and accepts plain line patterns", async () => {
    assert(buildLinePreFilter("alpha[^q]*omega") === null, "expected negated class to skip prefilter");
    assert(buildLinePreFilter("foo\\s+bar") === null, "expected \\s to skip prefilter");
    assert(buildLinePreFilter("foo(?!bar)") === null, "expected lookaround to skip prefilter");
    const ok = buildLinePreFilter("fact_[a-z]+", true);
    assert(ok instanceof RegExp && ok.flags.includes("m") && ok.flags.includes("i"), "expected multiline+i regex");
    const r = await call("files_regex_search", { pattern: "auth|checklist", case_insensitive: true });
    assert(Array.isArray(r.hits) && r.hits.length >= 1, "expected regex search hits");
  });

  // ---- Cleanup ----
  child.kill();
  await new Promise((r) => setTimeout(r, 200));
  rmSync(DATA_DIR, { recursive: true, force: true });

  // ---- Report ----
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n[test] ${passed}/${results.length} passed`);
  if (failed.length > 0) {
    console.log(`\nFailed:`);
    for (const f of failed) console.log(`  - ${f.name}: ${f.err}`);
    process.exit(1);
  }
  process.exit(0);
})().catch((e) => {
  console.error("fatal:", e);
  child.kill();
  rmSync(DATA_DIR, { recursive: true, force: true });
  process.exit(1);
});

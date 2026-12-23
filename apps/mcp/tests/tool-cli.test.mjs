import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfirmStore } from "../dist/hands/confirm.js";

const here = dirname(fileURLToPath(import.meta.url));
const toolCli = resolve(here, "..", "dist", "tool-cli.js");

function runTool(args, { cwd, dataDir, input, env } = {}) {
  const res = spawnSync(process.execPath, [toolCli, ...args], {
    cwd,
    input,
    encoding: "utf8",
    timeout: 15000,
    env: {
      ...process.env,
      KONTEXTA_DATA_DIR: dataDir,
      KONTEXTA_CLI_MODE: "1",
      ...env,
    },
  });
  return res;
}

test("ConfirmStore persists tokens across separate instances and enforces single-use + expiry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kxta-confirm-"));
  const persistPath = join(dir, "hands-pending.json");
  try {
    const store1 = new ConfirmStore({ ttlMs: 5000, persistPath });
    const token = store1.stash({
      toolName: "demo__echo",
      projectName: "demo",
      resolvedArgv: [process.execPath, "-e", "console.log('cross-process-ok')"],
      workingDir: dir,
      env: {},
      execute: async () => ({
        status: "success",
        exitCode: 0,
        durationMs: 1,
        workingDir: dir,
        stdout: "in-mem",
        stderr: "",
        resolvedArgv: [],
      }),
    });

    assert.equal(existsSync(persistPath), true);
    if (process.platform !== "win32") {
      assert.equal(statSync(persistPath).mode & 0o777, 0o600);
    }

    // Separate instance (no in-memory entry) consumes persisted token and executes process
    const store2 = new ConfirmStore({ ttlMs: 5000, persistPath });
    const consumed = store2.consume(token);
    assert.ok(consumed);
    assert.equal(consumed.toolName, "demo__echo");
    const execResult = await consumed.execute();
    assert.equal(execResult.status, "success");
    assert.match(execResult.stdout, /cross-process-ok/);

    // Single-use guarantee: second consume fails
    assert.equal(store2.consume(token), null);

    // Expired token is rejected
    const storeShort = new ConfirmStore({ ttlMs: 20, persistPath });
    const expired = storeShort.stash({
      toolName: "demo__echo",
      projectName: "demo",
      resolvedArgv: [process.execPath, "-e", "console.log('nope')"],
      workingDir: dir,
      env: {},
      execute: async () => /** @type any */ ({ status: "success" }),
    });
    await new Promise((r) => setTimeout(r, 50));
    const store3 = new ConfirmStore({ ttlMs: 5000, persistPath });
    assert.equal(store3.consume(expired), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tool-cli executes list, schema, context, create/search/read, journal, batch, rules, and bundle in-process", () => {
  const dir = mkdtempSync(join(tmpdir(), "kxta-toolcli-"));
  const dataDir = join(dir, "data");
  const projDir = join(dir, "proj");
  rmSync(dir, { recursive: true, force: true });

  // Recreate workspace dirs cleanly
  execFileSync(process.execPath, ["-e", `require('fs').mkdirSync(${JSON.stringify(dataDir)}, {recursive:true}); require('fs').mkdirSync(${JSON.stringify(projDir)}, {recursive:true});`]);

  try {
    // 1. list --json
    const listRes = runTool(["list", "--json"], { cwd: projDir, dataDir });
    assert.equal(listRes.status, 0, listRes.stderr);
    const tools = JSON.parse(listRes.stdout);
    const names = new Set(tools.map((t) => t.name));
    assert.ok(names.has("files_search"));
    assert.ok(names.has("files_create"));
    assert.ok(names.has("journal_write"));
    assert.ok(names.has("hands_confirm"));

    // 2. schema files_search
    const schemaRes = runTool(["schema", "files_search"], { cwd: projDir, dataDir });
    assert.equal(schemaRes.status, 0, schemaRes.stderr);
    const schemaJson = JSON.parse(schemaRes.stdout);
    assert.equal(schemaJson.name, "files_search");
    assert.ok(schemaJson.inputSchema);

    // 3. context --compact
    const ctxRes = runTool(["context", "--compact"], { cwd: projDir, dataDir });
    assert.equal(ctxRes.status, 0, ctxRes.stderr);
    assert.match(ctxRes.stdout, /Kontexta welcome/);

    // 4. call files_create via stdin
    const createPayload = JSON.stringify({
      files: [
        {
          destination: "knowledge",
          kind: "note",
          title: "Quantum No-MCP Guide",
          content: "# Quantum Guide\n\n## Summary\nDirect CLI mode avoids MCP restrictions.\n\n## Details\nEverything works offline.",
          tags: ["cli", "guide"],
        },
      ],
    });
    const createRes = runTool(["call", "files_create", "-"], {
      cwd: projDir,
      dataDir,
      input: createPayload,
    });
    assert.equal(createRes.status, 0, createRes.stderr);
    const created = JSON.parse(createRes.stdout);
    const fileId = created.created?.[0]?.id ?? created.id;
    assert.ok(typeof fileId === "number" && fileId > 0, `unexpected create output: ${createRes.stdout}`);

    // 5. search
    const searchRes = runTool(["search", "Quantum", "--scope", "kb"], { cwd: projDir, dataDir });
    assert.equal(searchRes.status, 0, searchRes.stderr);
    assert.match(searchRes.stdout, /Quantum No-MCP Guide/);

    // 6. read outline + section + full
    const outlineRes = runTool(["read", String(fileId), "--outline"], { cwd: projDir, dataDir });
    assert.equal(outlineRes.status, 0, outlineRes.stderr);
    assert.match(outlineRes.stdout, /Summary/);

    const sectionRes = runTool(["read", String(fileId), "--section", "Summary"], { cwd: projDir, dataDir });
    assert.equal(sectionRes.status, 0, sectionRes.stderr);
    assert.match(sectionRes.stdout, /Direct CLI mode avoids MCP restrictions/);

    // 7. journal note
    const journalRes = runTool(["journal", "note", "Shipped direct CLI mode", "--tags", "cli,arch"], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(journalRes.status, 0, journalRes.stderr);

    // 8. batch (all succeed -> exit 0)
    const batchIn = [
      JSON.stringify({ tool: "files_describe", args: { id: fileId } }),
      JSON.stringify({ tool: "tags_list", args: {} }),
    ].join("\n") + "\n";
    const batchRes = runTool(["batch"], { cwd: projDir, dataDir, input: batchIn });
    assert.equal(batchRes.status, 0, batchRes.stderr);
    const batchLines = batchRes.stdout.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(batchLines.length, 2);
    assert.equal(batchLines[0].isError, false);
    assert.equal(batchLines[1].isError, false);

    // 9. rules --write (created then unchanged)
    const rules1 = runTool(["rules", "--write", "CLAUDE.md"], { cwd: projDir, dataDir });
    assert.equal(rules1.status, 0, rules1.stderr);
    assert.match(rules1.stdout, /CLAUDE\.md: created/);
    const claudeMd = readFileSync(join(projDir, "CLAUDE.md"), "utf8");
    assert.match(claudeMd, /<!-- BEGIN kontexta:rules v\d+\.\d+\.\d+ -->/);
    assert.match(claudeMd, /<!-- kontexta:flavor skill-bridge -->/);
    assert.match(claudeMd, /<!-- kontexta:refresh kontexta rules --write -->/);

    const rules2 = runTool(["rules", "--write", "CLAUDE.md"], { cwd: projDir, dataDir });
    assert.equal(rules2.status, 0, rules2.stderr);
    assert.match(rules2.stdout, /CLAUDE\.md: unchanged/);

    // 10. bundle
    const bundleRes = runTool(["bundle", "--out", ".kontexta/briefing.md"], { cwd: projDir, dataDir });
    assert.equal(bundleRes.status, 0, bundleRes.stderr);
    const briefing = readFileSync(join(projDir, ".kontexta", "briefing.md"), "utf8");
    assert.match(briefing, /# Kontexta Offline Context Briefing/);
    assert.match(briefing, /Quantum No-MCP Guide/);

    // 11. search --limit truncates parsed.matches & recomputes total_est_tokens
    const createSecond = runTool(["call", "files_create", "-"], {
      cwd: projDir,
      dataDir,
      input: JSON.stringify({
        files: [
          {
            destination: "knowledge",
            kind: "note",
            title: "Quantum Second Note",
            content: "# Quantum Second\nMore details about Quantum CLI testing.",
            tags: ["cli"],
          },
        ],
      }),
    });
    assert.equal(createSecond.status, 0, createSecond.stderr);

    const limitedRes = runTool(["search", "Quantum", "--scope", "kb", "--limit", "1"], { cwd: projDir, dataDir });
    assert.equal(limitedRes.status, 0, limitedRes.stderr);
    const limitedJson = JSON.parse(limitedRes.stdout);
    assert.equal(limitedJson.matches.length, 1);
    assert.equal(limitedJson.total_est_tokens, limitedJson.matches[0].est_tokens);

    // 12. search --scope project filters out KB-only notes and rejects invalid scopes
    const projOnlyRes = runTool(["search", "Quantum", "--scope", "project"], { cwd: projDir, dataDir });
    assert.equal(projOnlyRes.status, 0, projOnlyRes.stderr);
    const projOnlyJson = JSON.parse(projOnlyRes.stdout);
    assert.equal(projOnlyJson.matches.length, 0);

    const bogusScopeRes = runTool(["search", "Quantum", "--scope", "bogus"], { cwd: projDir, dataDir });
    assert.equal(bogusScopeRes.status, 1);
    assert.match(bogusScopeRes.stderr, /invalid --scope/);

    // 13. --hook-source accepted cleanly on context and unknown flags print concise error (no stack trace)
    const hookCtxRes = runTool(["context", "--compact", "--hook-source", "kontexta-skill"], { cwd: projDir, dataDir });
    assert.equal(hookCtxRes.status, 0, hookCtxRes.stderr);
    assert.match(hookCtxRes.stdout, /Kontexta welcome/);

    const badFlagRes = runTool(["search", "Quantum", "--limt", "1"], { cwd: projDir, dataDir });
    assert.equal(badFlagRes.status, 1);
    assert.match(badFlagRes.stderr, /Unknown option/);
    assert.doesNotMatch(badFlagRes.stderr, /\n\s+at\s+/);

    // 14. Dangling symlink guard on both rules --write and bundle --out
    if (process.platform !== "win32") {
      const danglingRules = join(projDir, "DANGLING_RULES.md");
      const danglingBundle = join(projDir, "dangling-briefing.md");
      symlinkSync(join(projDir, "nonexistent-target-1.md"), danglingRules);
      symlinkSync(join(projDir, "nonexistent-target-2.md"), danglingBundle);

      const rulesSymRes = runTool(["rules", "--write", "DANGLING_RULES.md"], { cwd: projDir, dataDir });
      assert.equal(rulesSymRes.status, 1);
      assert.match(rulesSymRes.stderr, /symlink/i);
      assert.equal(existsSync(join(projDir, "nonexistent-target-1.md")), false);

      const bundleSymRes = runTool(["bundle", "--out", "dangling-briefing.md"], { cwd: projDir, dataDir });
      assert.equal(bundleSymRes.status, 1);
      assert.match(bundleSymRes.stderr, /symlink/i);
      assert.equal(existsSync(join(projDir, "nonexistent-target-2.md")), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("destructive tools require single-use confirmation token in call and batch", () => {
  const dir = mkdtempSync(join(tmpdir(), "kxta-destructive-"));
  const dataDir = join(dir, "data");
  const projDir = join(dir, "proj");
  execFileSync(
    process.execPath,
    ["-e", `require('fs').mkdirSync(${JSON.stringify(dataDir)}, {recursive:true}); require('fs').mkdirSync(${JSON.stringify(projDir)}, {recursive:true});`],
  );

  try {
    const createRes = runTool(["call", "files_create", "-"], {
      cwd: projDir,
      dataDir,
      input: JSON.stringify({
        files: [
          {
            destination: "knowledge",
            kind: "note",
            title: "Delete Me",
            content: "# Delete Me\nTemporary note.",
          },
          {
            destination: "knowledge",
            kind: "note",
            title: "Delete Via Batch",
            content: "# Delete Via Batch\nTemporary note.",
          },
        ],
      }),
    });
    assert.equal(createRes.status, 0, createRes.stderr);
    const created = JSON.parse(createRes.stdout);
    const id1 = created.created[0].id;
    const id2 = created.created[1].id;

    // 1. call files_delete without --confirm returns exit 2 and leaves file intact
    const pendingRes = runTool(["call", "files_delete", JSON.stringify({ ids: [id1] })], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(pendingRes.status, 2, pendingRes.stderr);
    const pending = JSON.parse(pendingRes.stdout);
    assert.equal(pending.status, "confirmation_required");
    assert.equal(pending.tool, "files_delete");
    assert.equal(typeof pending.confirm_token, "string");
    assert.equal(runTool(["read", String(id1)], { cwd: projDir, dataDir }).status, 0);

    // 2. token cannot be used on a different destructive tool
    const wrongToolRes = runTool(["call", "folders_delete", "--confirm", pending.confirm_token], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(wrongToolRes.status, 1);
    assert.match(wrongToolRes.stderr, /Invalid, expired, or mismatched/);

    // 3. token works once on matching tool and deletes the stashed file
    const confirmRes = runTool(["call", "files_delete", "--confirm", pending.confirm_token], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(confirmRes.status, 0, confirmRes.stderr);
    assert.match(confirmRes.stdout, /deleted_count|deleted/);
    assert.equal(runTool(["read", String(id1)], { cwd: projDir, dataDir }).status, 1);

    // 4. token is single-use
    const reuseRes = runTool(["call", "files_delete", "--confirm", pending.confirm_token], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(reuseRes.status, 1);
    assert.match(reuseRes.stderr, /Invalid, expired, or mismatched/);

    // 5. batch enforces confirmation token on destructive tools
    const batchPending = runTool(["batch"], {
      cwd: projDir,
      dataDir,
      input: JSON.stringify({ tool: "files_delete", args: { ids: [id2] } }) + "\n",
    });
    assert.equal(batchPending.status, 1);
    const batchItem = JSON.parse(batchPending.stdout.trim());
    assert.equal(batchItem.status, "confirmation_required");
    assert.equal(runTool(["read", String(id2)], { cwd: projDir, dataDir }).status, 0);

    const batchConfirm = runTool(["batch"], {
      cwd: projDir,
      dataDir,
      input: JSON.stringify({ tool: "files_delete", confirm: batchItem.confirm_token }) + "\n",
    });
    assert.equal(batchConfirm.status, 0, batchConfirm.stdout);
    const batchDone = JSON.parse(batchConfirm.stdout.trim());
    assert.equal(batchDone.isError, false);
    assert.equal(runTool(["read", String(id2)], { cwd: projDir, dataDir }).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tool-cli enforces binary-level deny_tools and allow_tools policies", () => {
  const dir = mkdtempSync(join(tmpdir(), "kxta-policy-"));
  const dataDir = join(dir, "data");
  const projDir = join(dir, "proj");
  execFileSync(
    process.execPath,
    ["-e", `require('fs').mkdirSync(${JSON.stringify(dataDir)}, {recursive:true}); require('fs').mkdirSync(${JSON.stringify(projDir)}, {recursive:true});`],
  );

  try {
    // 1. KONTEXTA_DENY_TOOLS blocks before confirmation token issuance and matches wildcards
    const denyRes = runTool(["call", "files_delete", '{"ids":[1]}'], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_DENY_TOOLS: "files_delete,hands_*" },
    });
    assert.equal(denyRes.status, 1);
    assert.match(denyRes.stderr, /denied by policy/i);

    const denyWildRes = runTool(["call", "hands_list", "{}"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_DENY_TOOLS: "files_delete,hands_*" },
    });
    assert.equal(denyWildRes.status, 1);
    assert.match(denyWildRes.stderr, /denied by policy/i);

    const allowedSearch = runTool(["search", "anything"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_DENY_TOOLS: "files_delete,hands_*" },
    });
    assert.equal(allowedSearch.status, 0, allowedSearch.stderr);

    // 2. KONTEXTA_ALLOW_TOOLS restricts both ergonomic commands and call
    const allowSearch = runTool(["search", "anything"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_ALLOW_TOOLS: "files_search,files_read" },
    });
    assert.equal(allowSearch.status, 0, allowSearch.stderr);

    const blockJournal = runTool(["journal", "note", "blocked"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_ALLOW_TOOLS: "files_search,files_read" },
    });
    assert.equal(blockJournal.status, 1);
    assert.match(blockJournal.stderr, /not allowed by policy/i);

    const blockCreate = runTool(["call", "files_create", "{}"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_ALLOW_TOOLS: "files_search,files_read" },
    });
    assert.equal(blockCreate.status, 1);
    assert.match(blockCreate.stderr, /not allowed by policy/i);

    // 3. policy.json deny wins over KONTEXTA_ALLOW_TOOLS=*
    writeFileSync(
      join(dataDir, "policy.json"),
      JSON.stringify({ deny_tools: ["tags_*"] }),
      "utf8",
    );
    const denyWins = runTool(["call", "tags_list", "{}"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_ALLOW_TOOLS: "*" },
    });
    assert.equal(denyWins.status, 1);
    assert.match(denyWins.stderr, /denied by policy/i);

    // 4. invalid KONTEXTA_POLICY_FILE fails closed
    const badPolicyPath = join(dir, "bad-policy.json");
    writeFileSync(badPolicyPath, "{not-valid-json", "utf8");
    const badPolicyRes = runTool(["search", "anything"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_POLICY_FILE: badPolicyPath },
    });
    assert.equal(badPolicyRes.status, 1);
    assert.match(badPolicyRes.stderr, /Invalid JSON in tool policy file/i);

    // 5. KONTEXTA_POLICY_FILE intersects with dataDir/policy.json (cannot weaken deny_tools)
    const emptyPolicyPath = join(dir, "empty-policy.json");
    writeFileSync(emptyPolicyPath, JSON.stringify({}), "utf8");
    const stillDenied = runTool(["call", "tags_list", "{}"], {
      cwd: projDir,
      dataDir,
      env: { KONTEXTA_POLICY_FILE: emptyPolicyPath },
    });
    assert.equal(stillDenied.status, 1);
    assert.match(stillDenied.stderr, /denied by policy/i);

    // 6. explicit allow_tools: [] fails closed (deny all)
    writeFileSync(
      join(dataDir, "policy.json"),
      JSON.stringify({ allow_tools: [] }),
      "utf8",
    );
    const emptyAllowRes = runTool(["search", "anything"], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(emptyAllowRes.status, 1);
    assert.match(emptyAllowRes.stderr, /not allowed by policy/i);

    // 7. bundle respects deny_tools: ["files_list"]
    writeFileSync(
      join(dataDir, "policy.json"),
      JSON.stringify({ deny_tools: ["files_list"] }),
      "utf8",
    );
    const bundleDenied = runTool(["bundle"], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(bundleDenied.status, 1);
    assert.match(bundleDenied.stderr, /denied by policy/i);

    // 8. non-object JSON args rejected on call
    const nullArgsRes = runTool(["call", "files_delete", "null"], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(nullArgsRes.status, 1);
    assert.match(nullArgsRes.stderr, /expected a JSON object/i);

    const arrayArgsRes = runTool(["call", "files_delete", "[]"], {
      cwd: projDir,
      dataDir,
    });
    assert.equal(arrayArgsRes.status, 1);
    assert.match(arrayArgsRes.stderr, /expected a JSON object/i);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runToolCli supports consecutive in-process invocations cleanly", async () => {
  const { runToolCli } = await import("../dist/tool-cli.js");
  const dir = mkdtempSync(join(tmpdir(), "kxta-multi-inproc-"));
  const prevDataDir = process.env.KONTEXTA_DATA_DIR;
  process.env.KONTEXTA_DATA_DIR = dir;
  try {
    const code1 = await runToolCli(["list", "--json"]);
    const code2 = await runToolCli(["context", "--compact", "--hook-source", "kontexta-skill"]);
    assert.equal(code1, 0);
    assert.equal(code2, 0);
  } finally {
    if (prevDataDir === undefined) delete process.env.KONTEXTA_DATA_DIR;
    else process.env.KONTEXTA_DATA_DIR = prevDataDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

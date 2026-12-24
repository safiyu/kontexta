#!/usr/bin/env node
// Direct stateless in-process MCP tool runner for `kontexta <cmd>`.
// Runs in-process over InMemoryTransport with zero Python, zero loopback sockets, and zero background daemons.

import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { RULE_BLOCK_VERSION, closeDatabase, getDataDir, listFiles } from "kxta-core";
import { DestructiveConfirmStore, isDestructiveTool } from "./destructive-confirm.js";
import { assertToolAllowed } from "./tool-policy.js";

process.env.KONTEXTA_CLI_MODE = "1";

const USAGE = `kontexta — direct no-MCP CLI bridge

Usage:
  kontexta context [--compact] [--json]
  kontexta search <query> [--limit N] [--scope kb|project|all] [--project ID] [--tags a,b] [--regex] [--bodies] [--max-tokens N]
  kontexta read <id...> [--section HEADING] [--outline]
  kontexta journal <note|append|intent> <text|-> [--tags a,b]
  kontexta actions [--status open|done|dismissed|all] [--kind action|question|task|all]
  kontexta calendar [--days N] [--conflicts]
  kontexta list [--json]
  kontexta schema <tool>
  kontexta call <tool> [json-args | -] [--confirm <token>]
  kontexta batch                        (JSONL on stdin: {"tool":"...","args":{...},"confirm":"..."})
  kontexta rules [--write [file]] [--cmd <prefix>]
  kontexta bundle [--out <path>] [--max-notes N]
`;

function print(s: string): void {
  process.stdout.write(s.endsWith("\n") ? s : s + "\n");
}

function readStdin(): Promise<string> {
  return new Promise((resolveStdin, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    process.stdin.on("end", () => resolveStdin(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

function resultText(result: any): string {
  const out: string[] = [];
  for (const item of result?.content ?? []) {
    out.push(item?.type === "text" ? String(item.text ?? "") : JSON.stringify(item));
  }
  return out.join("\n");
}

function compactContextText(raw: string): string {
  return raw
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => !(l === "" && arr[idx - 1] === ""))
    .join("\n")
    .trim();
}

function shortDesc(desc: string | undefined, limit = 120): string {
  const text = (desc ?? "").replace(/\s+/g, " ").trim();
  const m = text.match(/[.!?](?:\s|$)/);
  if (m && m.index !== undefined && m.index + 1 <= limit) {
    return text.slice(0, m.index + 1).trim();
  }
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  const head = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return head.replace(/[,;:(]+$/, "") + "...";
}

function isSymlink(filePath: string): boolean {
  try {
    return lstatSync(filePath).isSymbolicLink();
  } catch (e: any) {
    if (e?.code === "ENOENT") return false;
    throw e;
  }
}

function atomicWriteFile(filePath: string, data: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(tmp, data, "utf8");
    renameSync(tmp, filePath);
  } catch (e) {
    try { unlinkSync(tmp); } catch {}
    throw e;
  }
}

const RULES_BEGIN_RE = /<!--\s*BEGIN\s+kontexta:rules\s+v(\d+\.\d+\.\d+)\s*-->/g;
const RULES_END_RE = /<!--\s*END\s+kontexta:rules(?:\s+v\d+\.\d+\.\d+)?\s*-->/g;

const CORE_RULES = [
  "**Session start:** call `{{CMD}} context --compact` (or `call admin_refresh_session_context`) on turn 1 if not already injected by a SessionStart hook. Print a 1-3 line greeting (date, profile, conflicts) unless the first message is a task.",
  "**All KB writes go through kontexta** (`call files_create` / `call files_update` / `journal note`). Never edit KB files directly with raw filesystem tools, and never write context artifacts (diagrams, specs, notes, `.mmd`) into the project repo: use `destination: \"knowledge\"`.",
  "**Search before reading:** run `{{CMD}} search \"<query>\"` (or `call files_regex_search` for substrings/symbols), then `{{CMD}} read <id...>` on the top hits. Pass multiple IDs to `read` instead of looping single reads.",
  "**Act on `journal.suggested_action`** in tool responses before the next call, or pass `\"journal_acknowledge\": true` inside JSON args to dismiss.",
  "**Tag new KB files** at creation (`tags` on `files_create`, or `tags_add`). Diagrams must be `.mmd` via `files_create` with `format: \"mmd\"`.",
  "**Confirm Hands tokens within 60 seconds** with `call hands_confirm '{\"token\":\"...\"}'`. Tokens are persisted across stateless CLI calls.",
  "**Log decisions** with `{{CMD}} journal note \"...\"` and **topic pivots** with `{{CMD}} journal intent \"...\"`.",
  "**Destructive or side-effectful tools** (`files_delete`, `folders_delete`, `files_restore`, `resources_delete_report`, `calendar_entities_delete`, `calendar_events_delete`, `hands_confirm`, ...) require user confirmation first. In CLI mode, destructive tools return a 60s single-use token; re-run with `--confirm <token>` only after user approval.",
];

export function renderRulesBlock(version: string, tools: Array<{ name: string; description?: string }>, cmd = "kontexta"): string {
  const lines: string[] = [
    `<!-- BEGIN kontexta:rules v${version} -->`,
    "<!-- kontexta:flavor skill-bridge -->",
    `<!-- kontexta:refresh ${cmd} rules --write -->`,
    "## kxta tools (via CLI bridge)",
    "",
    "Hot-path CLI commands (zero-MCP, direct SQLite):",
    `- \`${cmd} context [--compact]\` · load session profile, 7-day calendar & conflicts`,
    `- \`${cmd} search "<query>" [--scope kb|project|all] [--regex]\` · search notes & repos`,
    `- \`${cmd} read <id...> [--section HEADING] [--outline]\` · read files by ID`,
    `- \`${cmd} journal <note|append|intent> "<text>" [--tags a,b]\` · record decisions & pivots`,
    `- \`${cmd} actions\` / \`${cmd} calendar\` · inspect open actions, questions & schedule`,
    `- \`${cmd} call <tool> '<json-args>'\` / \`${cmd} schema <tool>\` · run or inspect any tool`,
    "",
    "Core rules:",
    ...CORE_RULES.map((r) => `- ${r.replaceAll("{{CMD}}", cmd)}`),
    "",
    "Full workflow rules and tool routing matrix: [KONTEXTA.md](./KONTEXTA.md) when present; read it before KB-heavy work.",
    "",
    "Tools:",
    ...tools.map((t) => `- \`${t.name}\` · ${shortDesc(t.description, 120)}`),
    "",
    `<!-- END kontexta:rules v${version} -->`,
  ];
  return lines.join("\n") + "\n";
}

export function applyRulesBlock(content: string, block: string): { action: "created" | "updated" | "unchanged"; next: string } {
  const begins = [...content.matchAll(new RegExp(RULES_BEGIN_RE.source, "g"))];
  if (begins.length === 0) {
    const sep = !content || content.endsWith("\n\n") ? "" : content.endsWith("\n") ? "\n" : "\n\n";
    return { action: "created", next: content + sep + block };
  }
  if (begins.length > 1) {
    throw new Error("duplicate kontexta rules marker found; fix the file by hand");
  }
  const begin = begins[0];
  const beginStart = begin.index ?? 0;
  const searchFrom = beginStart + begin[0].length;
  const endRe = new RegExp(RULES_END_RE.source, "g");
  endRe.lastIndex = searchFrom;
  const end = endRe.exec(content);
  if (!end) {
    throw new Error("kontexta rules marker is malformed (BEGIN with no matching END)");
  }
  const endPos = end.index + end[0].length;
  const trimmedBlock = block.replace(/\n$/, "");
  if (content.slice(beginStart, endPos) === trimmedBlock) {
    return { action: "unchanged", next: content };
  }
  return {
    action: "updated",
    next: content.slice(0, beginStart) + trimmedBlock + content.slice(endPos),
  };
}

export function writeRulesFile(path: string, block: string): "created" | "updated" | "unchanged" {
  if (isSymlink(path)) {
    throw new Error(`refusing to write through symlink: ${path}`);
  }
  const content = existsSync(path) ? readFileSync(path, "utf8") : "";
  const { action, next } = applyRulesBlock(content, block);
  if (action !== "unchanged") {
    atomicWriteFile(path, next);
  }
  return action;
}

async function withSession<T>(fn: (ctx: {
  client: any;
  loadProfileInstructions: () => string | undefined;
}) => Promise<T>): Promise<T> {
  const mod = await import("./index.js");
  mod.ensureCapture();
  mod.registerExtraToolsAndHands(true);

  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: "kxta-cli", version: mod.pkgVersion ?? "1.0.0" },
    { capabilities: {} },
  );

  await mod.server.connect(serverTransport);
  await client.connect(clientTransport);

  const origCallTool = client.callTool.bind(client);
  client.callTool = async (params: { name: string; arguments?: Record<string, unknown> }, ...extra: any[]) => {
    assertToolAllowed(params.name);
    return origCallTool(params, ...extra);
  };

  try {
    return await fn({
      client,
      loadProfileInstructions: mod.loadProfileInstructions,
    });
  } finally {
    try { await client.close(); } catch {}
    try { await mod.server.close(); } catch {}
    try { await clientTransport.close(); } catch {}
    try { await serverTransport.close(); } catch {}
    try { mod.shutdownCapture(); } catch {}
    try { closeDatabase(); } catch {}
  }
}

export async function runToolCli(argv: string[]): Promise<number> {
  try {
    return await dispatchToolCli(argv);
  } catch (err: any) {
    if (typeof err?.code === "string" && err.code.startsWith("ERR_PARSE_ARGS_")) {
      process.stderr.write(`${err.message}\n${USAGE}`);
      return 1;
    }
    process.stderr.write(`${err?.message ?? err}\n`);
    return 1;
  }
}

async function dispatchToolCli(argv: string[]): Promise<number> {
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    print(USAGE);
    return cmd ? 0 : 1;
  }
  const rest = argv.slice(1);
  const cwd = process.env.KXTA_CWD || process.cwd();

  if (cmd === "context") {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        compact: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        "hook-source": { type: "string" },
      },
    });
    return withSession(async ({ client, loadProfileInstructions }) => {
      const res = await client.callTool({ name: "admin_refresh_session_context", arguments: {} });
      const raw = resultText(res) || loadProfileInstructions() || "";
      const text = values.compact ? compactContextText(raw) : raw;
      if (values.json) print(JSON.stringify({ context: text }, null, 2));
      else print(text);
      return res.isError ? 1 : 0;
    });
  }

  if (cmd === "list") {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { json: { type: "boolean", default: false } },
    });
    return withSession(async ({ client }) => {
      const { tools } = await client.listTools();
      if (values.json) {
        print(JSON.stringify(tools.map((t: any) => ({ name: t.name, description: t.description ?? "" })), null, 2));
      } else {
        for (const t of tools) {
          print(`${t.name}: ${shortDesc(t.description, 120)}`);
        }
      }
      return 0;
    });
  }

  if (cmd === "schema") {
    const name = rest[0];
    if (!name) {
      process.stderr.write("schema needs a tool name\n");
      return 1;
    }
    return withSession(async ({ client }) => {
      const { tools } = await client.listTools();
      const found = tools.find((t: any) => t.name === name);
      if (!found) {
        process.stderr.write(`unknown tool: ${name}\n`);
        return 1;
      }
      print(JSON.stringify(found, null, 2));
      return 0;
    });
  }

  if (cmd === "search") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        limit: { type: "string" },
        scope: { type: "string", default: "all" },
        project: { type: "string" },
        tags: { type: "string" },
        regex: { type: "boolean", default: false },
        bodies: { type: "boolean", default: false },
        "max-tokens": { type: "string" },
        json: { type: "boolean", default: false },
      },
    });
    const query = positionals.join(" ").trim();
    if (!query) {
      process.stderr.write("usage: kontexta search <query> [options]\n");
      return 1;
    }
    if (!["all", "kb", "project"].includes(values.scope)) {
      process.stderr.write(`invalid --scope '${values.scope}' (expected all|kb|project)\n`);
      return 1;
    }
    const projectId =
      values.project !== undefined
        ? Number(values.project)
        : values.scope === "kb"
          ? null
          : undefined;
    if (values.project !== undefined && !Number.isFinite(projectId)) {
      process.stderr.write(`invalid --project ID: ${values.project}\n`);
      return 1;
    }
    const limit = values.limit !== undefined ? Number(values.limit) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      process.stderr.write(`invalid --limit: ${values.limit}\n`);
      return 1;
    }

    return withSession(async ({ client }) => {
      if (values.regex) {
        const args: Record<string, unknown> = { pattern: query };
        if (projectId !== undefined) args.project_id = projectId;
        if (values.scope === "project" && projectId === undefined) args.kind = "project";
        if (limit !== undefined) args.max_files = limit;
        const res = await client.callTool({ name: "files_regex_search", arguments: args });
        print(resultText(res));
        return res.isError ? 1 : 0;
      }

      const args: Record<string, unknown> = { query };
      if (projectId !== undefined) args.project_id = projectId;
      if (values.scope === "project" && projectId === undefined) args.kind = "project";
      if (values.tags) args.tags = values.tags.split(",").map((s) => s.trim()).filter(Boolean);
      if (values.bodies) args.include_bodies = true;
      if (values["max-tokens"]) {
        const mt = Number(values["max-tokens"]);
        if (!Number.isInteger(mt) || mt <= 0) {
          process.stderr.write(`invalid --max-tokens: ${values["max-tokens"]}\n`);
          return 1;
        }
        args.max_tokens = mt;
      }

      const res = await client.callTool({ name: "files_search", arguments: args });
      const raw = resultText(res);
      if (res.isError) {
        print(raw);
        return 1;
      }

      if (limit !== undefined) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.matches)) {
            parsed.matches = parsed.matches.slice(0, limit);
            parsed.total_est_tokens = parsed.matches.reduce(
              (sum: number, f: any) => sum + (typeof f?.est_tokens === "number" ? f.est_tokens : 0),
              0,
            );
            print(JSON.stringify(parsed, null, 2));
            return 0;
          }
          if (Array.isArray(parsed.results)) {
            parsed.results = parsed.results.slice(0, limit);
            print(JSON.stringify(parsed, null, 2));
            return 0;
          }
          if (Array.isArray(parsed)) {
            print(JSON.stringify(parsed.slice(0, limit), null, 2));
            return 0;
          }
        } catch {
          // Non-JSON search envelope (e.g. include_bodies bundle) prints verbatim
        }
      }
      print(raw);
      return 0;
    });
  }

  if (cmd === "read") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        section: { type: "string" },
        outline: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
    });
    const ids = positionals.map((p) => Number(p));
    if (ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
      process.stderr.write("usage: kontexta read <id...> [--section HEADING] [--outline]\n");
      return 1;
    }
    return withSession(async ({ client }) => {
      if (values.outline) {
        if (ids.length > 1) {
          process.stderr.write("--outline accepts a single file ID\n");
          return 1;
        }
        const res = await client.callTool({ name: "files_read_outline", arguments: { file_id: ids[0] } });
        print(resultText(res));
        return res.isError ? 1 : 0;
      }
      const args: Record<string, unknown> = ids.length === 1 ? { id: ids[0] } : { ids };
      if (values.section) {
        if (ids.length > 1) {
          process.stderr.write("--section requires a single file ID\n");
          return 1;
        }
        args.section = values.section;
      }
      const res = await client.callTool({ name: "files_read", arguments: args });
      print(resultText(res));
      return res.isError ? 1 : 0;
    });
  }

  if (cmd === "journal") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { tags: { type: "string" } },
    });
    const [kind, ...textParts] = positionals;
    if (!kind || !["note", "append", "intent"].includes(kind)) {
      process.stderr.write("usage: kontexta journal <note|append|intent> <text|-> [--tags a,b]\n");
      return 1;
    }
    let bodyText = textParts.join(" ");
    if (bodyText === "-") {
      bodyText = (await readStdin()).trimEnd();
    }
    if (!bodyText.trim()) {
      process.stderr.write(`journal ${kind} requires non-empty text\n`);
      return 1;
    }
    const args: Record<string, unknown> = { kind };
    if (kind === "intent") {
      args.summary = bodyText;
    } else {
      args.text = bodyText;
      if (kind === "note" && values.tags) {
        args.tags = values.tags.split(",").map((s) => s.trim()).filter(Boolean);
      }
    }
    return withSession(async ({ client }) => {
      const res = await client.callTool({ name: "journal_write", arguments: args });
      print(resultText(res));
      return res.isError ? 1 : 0;
    });
  }

  if (cmd === "actions") {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        status: { type: "string", default: "open" },
        kind: { type: "string" },
        json: { type: "boolean", default: false },
      },
    });
    const statusMap: Record<string, string> = {
      open: "open",
      done: "done",
      resolved: "done",
      dismissed: "dismissed",
      all: "all",
    };
    const status = statusMap[values.status];
    if (!status) {
      process.stderr.write(`invalid --status '${values.status}' (expected open|done|dismissed|all)\n`);
      return 1;
    }
    const args: Record<string, unknown> = { status };
    if (values.kind && values.kind !== "all") {
      const k = values.kind === "task" ? "action" : values.kind;
      if (k !== "action" && k !== "question") {
        process.stderr.write(`invalid --kind '${values.kind}' (expected action|question|all)\n`);
        return 1;
      }
      args.kind = k;
    }
    return withSession(async ({ client }) => {
      const res = await client.callTool({ name: "actions_list", arguments: args });
      print(resultText(res));
      return res.isError ? 1 : 0;
    });
  }

  if (cmd === "calendar") {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        days: { type: "string", default: "7" },
        conflicts: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
      },
    });
    const days = Number(values.days);
    if (!Number.isFinite(days) || days <= 0) {
      process.stderr.write(`invalid --days: ${values.days}\n`);
      return 1;
    }
    const now = new Date();
    const from = now.toISOString();
    const to = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    return withSession(async ({ client }) => {
      const toolName = values.conflicts ? "calendar_events_conflicts" : "calendar_events_list";
      const res = await client.callTool({ name: toolName, arguments: { from, to } });
      print(resultText(res));
      return res.isError ? 1 : 0;
    });
  }

  if (cmd === "call") {
    let confirmToken: string | undefined;
    const positionals: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (arg === "--confirm") {
        const next = rest[i + 1];
        if (!next) {
          process.stderr.write("--confirm requires a token\n");
          return 1;
        }
        confirmToken = next;
        i += 1;
      } else if (arg.startsWith("--confirm=")) {
        const val = arg.slice("--confirm=".length);
        if (!val) {
          process.stderr.write("--confirm requires a token\n");
          return 1;
        }
        confirmToken = val;
      } else {
        positionals.push(arg);
      }
    }
    const toolName = positionals[0];
    if (!toolName) {
      process.stderr.write("call needs a tool name\n");
      return 1;
    }
    assertToolAllowed(toolName);

    let raw = positionals[1] ?? "{}";
    if (confirmToken && isDestructiveTool(toolName) && positionals[1] !== undefined) {
      process.stderr.write("Do not pass JSON args alongside --confirm; confirmation executes the stashed arguments\n");
      return 1;
    }
    if (raw === "-") {
      raw = await readStdin();
    }
    let parsed: Record<string, unknown>;
    try {
      const val = JSON.parse(raw || "{}");
      if (val === null || typeof val !== "object" || Array.isArray(val)) {
        process.stderr.write("invalid JSON args: expected a JSON object\n");
        return 1;
      }
      parsed = val as Record<string, unknown>;
    } catch (e: any) {
      process.stderr.write(`invalid JSON args: ${e?.message ?? e}\n`);
      return 1;
    }

    let finalArgs = parsed;
    if (isDestructiveTool(toolName)) {
      const store = new DestructiveConfirmStore({
        persistPath: resolve(getDataDir(), "destructive-pending.json"),
      });
      if (!confirmToken) {
        const { token } = store.stash(toolName, parsed);
        print(
          JSON.stringify(
            {
              status: "confirmation_required",
              tool: toolName,
              args: parsed,
              confirm_token: token,
              expires_in_seconds: 60,
              message:
                "Destructive tool requires explicit user confirmation. Re-run with --confirm <token> within 60 seconds.",
              confirm_command: `kontexta call ${toolName} --confirm ${token}`,
            },
            null,
            2,
          ),
        );
        return 2;
      }
      const consumed = store.consume(confirmToken, toolName);
      if (!consumed) {
        process.stderr.write(`Invalid, expired, or mismatched confirmation token for ${toolName}\n`);
        return 1;
      }
      finalArgs = consumed.args;
    }

    return withSession(async ({ client }) => {
      const res = await client.callTool({ name: toolName, arguments: finalArgs });
      print(resultText(res));
      return res.isError ? 1 : 0;
    });
  }

  if (cmd === "batch") {
    const raw = await readStdin();
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    return withSession(async ({ client }) => {
      let failed = false;
      const store = new DestructiveConfirmStore({
        persistPath: resolve(getDataDir(), "destructive-pending.json"),
      });
      for (const line of lines) {
        let item: { tool?: string; args?: Record<string, unknown>; confirm?: string };
        try {
          item = JSON.parse(line);
        } catch (e: any) {
          failed = true;
          print(JSON.stringify({ tool: null, isError: true, text: `invalid JSON line: ${e?.message ?? e}` }));
          continue;
        }
        if (!item.tool) {
          failed = true;
          print(JSON.stringify({ tool: null, isError: true, text: "missing tool field" }));
          continue;
        }
        try {
          assertToolAllowed(item.tool);
          let callArgs = item.args ?? {};
          if (isDestructiveTool(item.tool)) {
            if (!item.confirm) {
              const { token } = store.stash(item.tool, callArgs);
              failed = true;
              print(
                JSON.stringify({
                  tool: item.tool,
                  isError: true,
                  status: "confirmation_required",
                  confirm_token: token,
                  expires_in_seconds: 60,
                  text: `Destructive tool "${item.tool}" requires explicit user confirmation. Re-run with "confirm": "${token}" within 60 seconds.`,
                }),
              );
              continue;
            }
            const consumed = store.consume(item.confirm, item.tool);
            if (!consumed) {
              failed = true;
              print(
                JSON.stringify({
                  tool: item.tool,
                  isError: true,
                  text: `Invalid, expired, or mismatched confirmation token for ${item.tool}`,
                }),
              );
              continue;
            }
            callArgs = consumed.args;
          }
          const res = await client.callTool({ name: item.tool, arguments: callArgs });
          const out = { tool: item.tool, isError: Boolean(res.isError), text: resultText(res) };
          failed = failed || out.isError;
          print(JSON.stringify(out));
        } catch (e: any) {
          failed = true;
          print(JSON.stringify({ tool: item.tool, isError: true, text: e?.message ?? String(e) }));
        }
      }
      return failed ? 1 : 0;
    });
  }

  if (cmd === "rules") {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        write: { type: "boolean", default: false },
        cmd: { type: "string", default: "kontexta" },
      },
    });
    if (positionals.length > 1 || (positionals.length > 0 && !values.write)) {
      process.stderr.write("usage: kontexta rules [--write [file]] [--cmd <prefix>]\n");
      return 1;
    }
    return withSession(async ({ client }) => {
      const { tools } = await client.listTools();
      const block = renderRulesBlock(RULE_BLOCK_VERSION, tools, values.cmd);
      if (!values.write) {
        process.stdout.write(block);
        return 0;
      }
      const target = resolve(cwd, positionals[0] ?? "CLAUDE.md");
      const action = writeRulesFile(target, block);
      print(`${relative(cwd, target) || target}: ${action}`);
      return 0;
    });
  }

  if (cmd === "bundle") {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: "string", default: ".kontexta/briefing.md" },
        "max-notes": { type: "string", default: "25" },
      },
    });
    const maxNotes = Number(values["max-notes"]);
    if (!Number.isInteger(maxNotes) || maxNotes <= 0) {
      process.stderr.write(`invalid --max-notes: ${values["max-notes"]}\n`);
      return 1;
    }
    const outPath = resolve(cwd, values.out);
    if (isSymlink(outPath)) {
      process.stderr.write(`refusing to write through symlink: ${outPath}\n`);
      return 1;
    }
    return withSession(async ({ client, loadProfileInstructions }) => {
      const ctxRes = await client.callTool({ name: "admin_refresh_session_context", arguments: {} });
      const contextText = resultText(ctxRes) || loadProfileInstructions() || "(no session context)";
      const actionsRes = await client.callTool({ name: "actions_list", arguments: { status: "open" } });
      let actionsSection = "_None_";
      try {
        const parsed = JSON.parse(resultText(actionsRes));
        const items = Array.isArray(parsed.items) ? parsed.items : [];
        if (items.length > 0) {
          actionsSection = items
            .slice(0, 30)
            .map((it: any) => `- [${it.kind}] (#${it.file_id}:${it.line ?? "?"}) ${it.text}`)
            .join("\n");
        }
      } catch {
        actionsSection = resultText(actionsRes) || "_Unavailable_";
      }

      assertToolAllowed("files_list");
      const kbFiles = listFiles({ dataDir: getDataDir(), filters: { project_id: null, include_content: false } });
      const sorted = [...kbFiles].sort((a, b) => {
        const rank = (c: string | null) => (c === "dictionary" ? 0 : c === "note" ? 1 : 2);
        const diff = rank(a.content_class) - rank(b.content_class);
        if (diff !== 0) return diff;
        return String(b.updated_at).localeCompare(String(a.updated_at));
      });
      const shown = sorted.slice(0, maxNotes);
      const indexLines = shown.length > 0
        ? shown.map((f) => `- \`#${f.id}\` [${f.content_class ?? "note"}] **${f.title}** — \`${f.path}\` (${String(f.updated_at).slice(0, 10)})`).join("\n")
        : "_No Knowledge Base files indexed yet._";

      const md = [
        "# Kontexta Offline Context Briefing",
        "",
        `> Generated at ${new Date().toISOString()}. Read-only snapshot for zero-MCP / zero-shell AI agents.`,
        "",
        "## Session Context (Profile, Schedule & Conflicts)",
        "",
        contextText.trim(),
        "",
        "## Open Actions & Questions",
        "",
        actionsSection,
        "",
        `## Knowledge Base Index (top ${shown.length} of ${kbFiles.length})`,
        "",
        indexLines,
        "",
      ].join("\n");

      atomicWriteFile(outPath, md);
      print(`Wrote ${relative(cwd, outPath) || outPath} (${kbFiles.length} KB files indexed)`);
      return 0;
    });
  }

  process.stderr.write(`Unknown command: ${cmd}\n${USAGE}`);
  return 1;
}

function isMain(): boolean {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  runToolCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`${err?.stack ?? err}\n`);
      process.exitCode = 1;
    },
  );
}

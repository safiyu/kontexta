import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { MCP_INSTALLERS } from "../../src/mcp-install/installers/index.js";
import type { McpCtx } from "../../src/mcp-install/types.js";
import { MalformedConfigError } from "../../src/hooks/installers/json-config.js";

const TOOLS = [{ name: "files_read", destructive: false }];
const ENTRY = { command: "/usr/local/bin/npx", args: ["-y", "kontexta-mcp"], env: { KONTEXTA_DATA_DIR: "/data/kx" } };
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));

describe.each([
  { id: "opencode", rel: [".config", "opencode", "opencode.json"] },
  { id: "kilo-code", rel: [".config", "kilo", "kilo.json"] },
])("local array MCP installer: $id", ({ id, rel }) => {
  let home: string;
  const inst = () => MCP_INSTALLERS[id];
  const ctx = (over: Partial<McpCtx> = {}): McpCtx => ({
    home,
    entry: ENTRY,
    approval: "prompt",
    previousApproval: "prompt",
    tools: TOOLS,
    version: "8.1.0",
    env: {},
    ...over,
  });
  const cfg = () => join(home, ...rel);
  const mkAppDir = () => mkdirSync(dirname(cfg()), { recursive: true });

  beforeEach(() => { home = mkdtempSync(join(tmpdir(), "kontexta-local-mcp-")); });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it("resolves its documented config path and refuses missing folders", () => {
    expect(inst().configPath(ctx())).toBe(cfg());
    expect(() => inst().install(ctx())).toThrow(/not found/i);
  });

  it("writes mcp.kxta with combined command array and environment object", () => {
    mkAppDir();
    const res = inst().install(ctx());
    expect(res.changed).toBe(true);
    expect(read(cfg()).mcp.kxta).toEqual({
      type: "local",
      command: ["/usr/local/bin/npx", "-y", "kontexta-mcp"],
      environment: { KONTEXTA_DATA_DIR: "/data/kx" },
      enabled: true,
    });
    expect(inst().status(ctx())).toMatchObject({ installed: true, current: true });
    expect(inst().install(ctx()).changed).toBe(false);
  });

  it("preserves user keys and other environment vars, backs up original file, and cleans up on uninstall", () => {
    mkAppDir();
    writeFileSync(cfg(), JSON.stringify({
      theme: "dark",
      mcp: {
        other: { type: "remote", url: "https://example.com/mcp" },
        kxta: { type: "local", command: ["old"], environment: { CUSTOM: "keep", KONTEXTA_DATA_DIR: "/old" }, enabled: false },
      },
    }));
    inst().install(ctx());
    expect(existsSync(`${cfg()}.kontexta-bak`)).toBe(true);
    const updated = read(cfg());
    expect(updated.theme).toBe("dark");
    expect(updated.mcp.other).toEqual({ type: "remote", url: "https://example.com/mcp" });
    expect(updated.mcp.kxta).toEqual({
      type: "local",
      command: ["/usr/local/bin/npx", "-y", "kontexta-mcp"],
      environment: { CUSTOM: "keep", KONTEXTA_DATA_DIR: "/data/kx" },
      enabled: false,
    });

    const un = inst().uninstall(ctx());
    expect(un.changed).toBe(true);
    expect(read(cfg())).toEqual({
      theme: "dark",
      mcp: { other: { type: "remote", url: "https://example.com/mcp" } },
    });
  });

  it("rejects malformed JSON or non-object mcp blocks", () => {
    mkAppDir();
    writeFileSync(cfg(), "{ bad json");
    expect(() => inst().install(ctx())).toThrow(MalformedConfigError);
    writeFileSync(cfg(), JSON.stringify({ mcp: [] }));
    expect(() => inst().install(ctx())).toThrow(/"mcp" is not an object/);
  });
});

describe("JSONC and config fallback support", () => {
  it("uses ~/.config/kilo/config.json if it already exists without kilo.json", () => {
    const home = mkdtempSync(join(tmpdir(), "kontexta-kilo-fallback-"));
    try {
      mkdirSync(join(home, ".config", "kilo"), { recursive: true });
      const fallback = join(home, ".config", "kilo", "config.json");
      writeFileSync(fallback, JSON.stringify({}));
      const ctx: McpCtx = { home, entry: ENTRY, approval: "prompt", previousApproval: "prompt", tools: TOOLS, version: "8.1.0", env: {} };
      expect(MCP_INSTALLERS["kilo-code"].configPath(ctx)).toBe(fallback);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("reads opencode.jsonc with comments and trailing commas cleanly", () => {
    const home = mkdtempSync(join(tmpdir(), "kontexta-opencode-jsonc-"));
    try {
      mkdirSync(join(home, ".config", "opencode"), { recursive: true });
      const p = join(home, ".config", "opencode", "opencode.jsonc");
      writeFileSync(p, `// OpenCode config\n{\n  "$schema": "https://opencode.ai/config.json",\n  "theme": "obsidian",\n}\n`);
      const ctx: McpCtx = { home, entry: ENTRY, approval: "prompt", previousApproval: "prompt", tools: TOOLS, version: "8.1.0", env: {} };
      expect(MCP_INSTALLERS.opencode.configPath(ctx)).toBe(p);
      expect(MCP_INSTALLERS.opencode.install(ctx).changed).toBe(true);
      expect(read(p)).toMatchObject({
        $schema: "https://opencode.ai/config.json",
        theme: "obsidian",
        mcp: { kxta: { type: "local", enabled: true } },
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

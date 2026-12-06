import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentId } from "../../hooks/agents.js";
import { MalformedConfigError, readJsonConfig } from "../../hooks/installers/json-config.js";
import { writeJsonWithBackup } from "../write.js";
import { sameEntry, type ServerEntry } from "../entry.js";
import type { McpCtx, McpInstaller, McpResult, McpStatus } from "../types.js";
import { SERVER_KEY } from "./json-servers.js";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

export interface LocalArrayMcpSpec {
  id: AgentId;
  label: string;
  path: (ctx: McpCtx) => string;
  notes?: string[];
}

function mcpMapOf(cfg: Json, path: string): Json {
  if (cfg.mcp === undefined) return {};
  if (!isObj(cfg.mcp)) throw new MalformedConfigError(path, '"mcp" is not an object');
  return cfg.mcp;
}

function toNormalizedServerEntry(raw: unknown): ServerEntry | undefined {
  if (!isObj(raw) || !Array.isArray(raw.command) || raw.command.length === 0) return undefined;
  const cmdParts = raw.command.map(String);
  const envObj = isObj(raw.environment) ? raw.environment : undefined;
  const dir = envObj && typeof envObj.KONTEXTA_DATA_DIR === "string" ? envObj.KONTEXTA_DATA_DIR : "";
  return {
    command: cmdParts[0],
    args: cmdParts.slice(1),
    ...(dir ? { env: { KONTEXTA_DATA_DIR: dir } } : {}),
  };
}

/**
 * Shared installer for agents using the OpenCode / Kilo Code `mcp` schema:
 * `{ mcp: { kxta: { type: "local", command: [cmd, ...args], environment?: {...}, enabled: true } } }`.
 */
export function localArrayMcpInstaller(spec: LocalArrayMcpSpec): McpInstaller {
  return {
    id: spec.id,
    entryHints: { absolute: true },
    supportsApproval: false,
    configPath: spec.path,
    install(ctx): McpResult {
      const path = spec.path(ctx);
      if (!existsSync(dirname(path))) {
        throw new Error(`${spec.label} config folder not found (${dirname(path)}); open ${spec.label} once, or add the server by hand from the INSTALL tab`);
      }
      const cfg = readJsonConfig(path, { allowComments: true });
      const mcp = { ...mcpMapOf(cfg, path) };
      const prior = isObj(mcp[SERVER_KEY]) ? (mcp[SERVER_KEY] as Json) : {};
      const next: Json = {
        ...prior,
        type: "local",
        command: [ctx.entry.command, ...ctx.entry.args],
      };
      if (!("enabled" in next)) next.enabled = true;

      const env: Record<string, unknown> = isObj(prior.environment) ? { ...prior.environment } : {};
      delete env.KONTEXTA_DATA_DIR;
      Object.assign(env, ctx.entry.env ?? {});
      if (Object.keys(env).length > 0) next.environment = env;
      else delete next.environment;

      mcp[SERVER_KEY] = next;
      const changed = writeJsonWithBackup(path, { ...cfg, mcp }, ctx.dryRun);
      return { agent: spec.id, path, changed, notes: [...(spec.notes ?? [])] };
    },
    uninstall(ctx): McpResult {
      const path = spec.path(ctx);
      if (!existsSync(path)) return { agent: spec.id, path, changed: false, notes: [] };
      const cfg = readJsonConfig(path, { allowComments: true });
      const mcp = { ...mcpMapOf(cfg, path) };
      delete mcp[SERVER_KEY];
      const nextCfg: Json = { ...cfg };
      if (Object.keys(mcp).length > 0) nextCfg.mcp = mcp;
      else delete nextCfg.mcp;
      return { agent: spec.id, path, changed: writeJsonWithBackup(path, nextCfg, ctx.dryRun), notes: [] };
    },
    status(ctx): McpStatus {
      let path = "";
      const notes: string[] = [];
      try {
        path = spec.path(ctx);
        const existing = mcpMapOf(readJsonConfig(path, { allowComments: true }), path)[SERVER_KEY];
        const norm = toNormalizedServerEntry(existing);
        return {
          agent: spec.id,
          path,
          installed: existing !== undefined,
          current: sameEntry(norm, ctx.entry),
          entry: norm,
          notes,
        };
      } catch (e) {
        notes.push((e as Error).message);
        return { agent: spec.id, path, installed: false, current: false, notes };
      }
    },
  };
}

export const opencodeMcpInstaller = localArrayMcpInstaller({
  id: "opencode",
  label: "OpenCode",
  path: (c) => {
    const xdgConfig = (c.env ?? process.env).XDG_CONFIG_HOME;
    const base = join(xdgConfig || join(c.home, ".config"), "opencode");
    const jsonPath = join(base, "opencode.json");
    if (existsSync(jsonPath)) return jsonPath;
    const jsoncPath = join(base, "opencode.jsonc");
    return existsSync(jsoncPath) ? jsoncPath : jsonPath;
  },
  notes: ["Restart OpenCode sessions to pick up the kxta MCP server."],
});

export const kiloCodeMcpInstaller = localArrayMcpInstaller({
  id: "kilo-code",
  label: "Kilo Code",
  path: (c) => {
    const xdgConfig = (c.env ?? process.env).XDG_CONFIG_HOME;
    const base = join(xdgConfig || join(c.home, ".config"), "kilo");
    for (const name of ["kilo.json", "kilo.jsonc", "config.json"]) {
      const cand = join(base, name);
      if (existsSync(cand)) return cand;
    }
    return join(base, "kilo.json");
  },
  notes: ["Restart Kilo Code to pick up the kxta MCP server."],
});

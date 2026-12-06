import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { McpCtx, McpInstaller, McpResult, McpStatus } from "../types.js";
import { jsonServersInstaller, SERVER_KEY } from "./json-servers.js";

function desktopConfigPath(ctx: McpCtx): string {
  const platform = ctx.platform ?? process.platform;
  if (platform === "darwin") {
    return join(ctx.home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  if (platform === "win32") {
    const env = ctx.env ?? process.env;
    const std = join(env.APPDATA ?? join(ctx.home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
    if (existsSync(std)) return std;
    const localAppData = env.LOCALAPPDATA ?? join(ctx.home, "AppData", "Local");
    const pkgsDir = join(localAppData, "Packages");
    try {
      if (existsSync(pkgsDir)) {
        for (const entry of readdirSync(pkgsDir)) {
          if (entry.startsWith("Claude_") && existsSync(join(pkgsDir, entry, "LocalCache", "Roaming", "Claude"))) {
            return join(pkgsDir, entry, "LocalCache", "Roaming", "Claude", "claude_desktop_config.json");
          }
        }
      }
    } catch {
      /* ignore unreadable Packages dir */
    }
    return std;
  }
  const xdgConfig = (ctx.env ?? process.env).XDG_CONFIG_HOME;
  return join(xdgConfig || join(ctx.home, ".config"), "Claude", "claude_desktop_config.json");
}

function hasClaudeCodeUserMcp(ctx: McpCtx): boolean {
  const p = join(ctx.home, ".claude.json");
  if (!existsSync(p)) return false;
  try {
    const servers = JSON.parse(readFileSync(p, "utf8"))?.mcpServers;
    return !!(servers && typeof servers === "object" && servers[SERVER_KEY] !== undefined);
  } catch {
    return false;
  }
}

const baseInstaller = jsonServersInstaller({
  id: "claude-desktop",
  label: "Claude Desktop",
  entryHints: { absolute: true },
  path: desktopConfigPath,
});

/**
 * Configures Claude Desktop Chat / Cowork via `claude_desktop_config.json`
 * (`mcpServers.kxta`) on macOS, Windows, and Linux without colliding with
 * Claude Code's `~/.claude/settings.json` hooks or permissions.
 */
export const claudeDesktopMcpInstaller: McpInstaller = {
  id: "claude-desktop",
  entryHints: baseInstaller.entryHints,
  supportsApproval: false,
  configPath: desktopConfigPath,
  install(ctx): McpResult {
    const base = baseInstaller.install(ctx);
    const notes = [...base.notes];
    if (!hasClaudeCodeUserMcp(ctx)) {
      notes.push("Using the Code tab in Claude Desktop? Connect `claude-code` as well (`kontexta connect install --agent claude-code`) for ~/.claude.json, hooks, and tool approvals.");
    }
    return { ...base, notes };
  },
  uninstall(ctx): McpResult {
    return baseInstaller.uninstall(ctx);
  },
  status(ctx): McpStatus {
    const st = baseInstaller.status(ctx);
    if (st.installed && !hasClaudeCodeUserMcp(ctx) && existsSync(join(ctx.home, ".claude.json"))) {
      return {
        ...st,
        notes: [
          ...st.notes,
          "~/.claude.json exists without kxta; connect Claude Code as well if you use the Code tab in Claude Desktop.",
        ],
      };
    }
    return st;
  },
};

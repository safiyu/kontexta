import type { McpInstaller } from "../types.js";
import { claudeCodeMcpInstaller } from "./claude-code.js";
import { claudeDesktopMcpInstaller } from "./claude-desktop.js";
import { codexMcpInstaller } from "./codex.js";
import { continueMcpInstaller } from "./continue.js";
import { hermesMcpInstaller } from "./hermes.js";
import { kiloCodeMcpInstaller, opencodeMcpInstaller } from "./opencode.js";
import {
  antigravityMcpInstaller,
  clineMcpInstaller,
  copilotMcpInstaller,
  cursorMcpInstaller,
  geminiMcpInstaller,
  kiroMcpInstaller,
  vscodeMcpInstaller,
  windsurfMcpInstaller,
  zedMcpInstaller,
} from "./json-servers.js";

export const MCP_INSTALLERS: Record<string, McpInstaller> = {
  "claude-code": claudeCodeMcpInstaller,
  "claude-desktop": claudeDesktopMcpInstaller,
  continue: continueMcpInstaller,
  hermes: hermesMcpInstaller,
  codex: codexMcpInstaller,
  copilot: copilotMcpInstaller,
  cursor: cursorMcpInstaller,
  windsurf: windsurfMcpInstaller,
  kiro: kiroMcpInstaller,
  cline: clineMcpInstaller,
  opencode: opencodeMcpInstaller,
  antigravity: antigravityMcpInstaller,
  gemini: geminiMcpInstaller,
  vscode: vscodeMcpInstaller,
  zed: zedMcpInstaller,
  "kilo-code": kiloCodeMcpInstaller,
};

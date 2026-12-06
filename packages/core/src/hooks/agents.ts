export interface AgentMeta {
  id: AgentId;
  name: string;
  hooksSupported: boolean;
  onboardable: boolean;
  /** True when `kontexta connect` can write this agent's MCP config. */
  mcpInstallable: boolean;
}

export const AGENTS = [
  { id: "claude-code", name: "Claude Code", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "codex", name: "Codex CLI", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "gemini", name: "Gemini CLI", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "copilot", name: "GitHub Copilot CLI", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "cursor", name: "Cursor", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "windsurf", name: "Windsurf", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "kiro", name: "Kiro", hooksSupported: false, onboardable: true, mcpInstallable: true },
  { id: "cline", name: "Cline", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "opencode", name: "OpenCode", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "claude-desktop", name: "Claude Desktop (Chat & Cowork)", hooksSupported: false, onboardable: true, mcpInstallable: true },
  { id: "antigravity", name: "Antigravity", hooksSupported: true, onboardable: true, mcpInstallable: true },
  { id: "continue", name: "Continue", hooksSupported: false, onboardable: true, mcpInstallable: true },
  { id: "aider", name: "Aider", hooksSupported: false, onboardable: true, mcpInstallable: false },
  { id: "hermes", name: "Hermes", hooksSupported: true, onboardable: false, mcpInstallable: true },
  { id: "vscode", name: "VS Code (Copilot)", hooksSupported: false, onboardable: true, mcpInstallable: true },
  { id: "zed", name: "Zed", hooksSupported: false, onboardable: true, mcpInstallable: true },
  { id: "kilo-code", name: "Kilo Code", hooksSupported: false, onboardable: true, mcpInstallable: true },
  { id: "roo-code", name: "Roo Code", hooksSupported: false, onboardable: true, mcpInstallable: false },
  { id: "generic", name: "Generic", hooksSupported: false, onboardable: true, mcpInstallable: false },
] as const satisfies readonly { id: string; name: string; hooksSupported: boolean; onboardable: boolean; mcpInstallable: boolean }[];

export type AgentId = (typeof AGENTS)[number]["id"];

export function isAgentId(x: string): x is AgentId {
  return AGENTS.some((a) => a.id === x);
}

export function agentMeta(id: string): AgentMeta | undefined {
  return AGENTS.find((a) => a.id === id) as AgentMeta | undefined;
}

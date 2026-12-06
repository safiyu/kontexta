"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Dialog } from "@/components/ui/dialog";

interface OnboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: number;
  projectName: string;
  onOnboarded: () => void;
}

const AGENTS = [
  { id: "generic", label: "Universal — AGENTS.md (Recommended)", path: "AGENTS.md" },
  { id: "claude-code", label: "Claude Code (CLAUDE.md)", path: "CLAUDE.md" },
  { id: "claude-desktop", label: "Claude Desktop (CLAUDE.md)", path: "CLAUDE.md" },
  { id: "codex", label: "Codex CLI (AGENTS.md)", path: "AGENTS.md" },
  { id: "cursor", label: "Cursor (.cursor/rules/kontexta.mdc)", path: ".cursor/rules/kontexta.mdc" },
  { id: "windsurf", label: "Windsurf (AGENTS.md)", path: "AGENTS.md" },
  { id: "kiro", label: "Kiro (.kiro/steering/kontexta.md)", path: ".kiro/steering/kontexta.md" },
  { id: "opencode", label: "OpenCode (AGENTS.md)", path: "AGENTS.md" },
  { id: "gemini", label: "Gemini CLI (GEMINI.md)", path: "GEMINI.md" },
  { id: "antigravity", label: "Antigravity (ANTIGRAVITY.md)", path: "ANTIGRAVITY.md" },
  { id: "copilot", label: "GitHub Copilot (.github/copilot-instructions.md)", path: ".github/copilot-instructions.md" },
  { id: "vscode", label: "VS Code Copilot (.github/copilot-instructions.md)", path: ".github/copilot-instructions.md" },
  { id: "zed", label: "Zed (AGENTS.md)", path: "AGENTS.md" },
  { id: "kilo-code", label: "Kilo Code (AGENTS.md)", path: "AGENTS.md" },
  { id: "roo-code", label: "Roo Code (.roorules)", path: ".roorules" },
  { id: "cline", label: "Cline (.clinerules)", path: ".clinerules" },
  { id: "continue", label: "Continue (.continue/rules/kontexta.md)", path: ".continue/rules/kontexta.md" },
  { id: "aider", label: "Aider (.aider/kontexta.md)", path: ".aider/kontexta.md" },
];

export function OnboardModal({ isOpen, onClose, projectId, projectName, onOnboarded }: OnboardModalProps) {
  const [targetAgent, setTargetAgent] = useState("generic");
  const [loading, setLoading] = useState(false);
  const selectedAgent = AGENTS.find((a) => a.id === targetAgent) ?? AGENTS[0];

  const handleOnboard = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/onboard`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetAgent }),
      });
      if (res.ok) {
        toast.success(`Onboarded ${projectName}`);
        onOnboarded();
        onClose();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || `Onboarding failed: HTTP ${res.status}`);
      }
    } catch (e) {
      toast.error("Failed to connect to server");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onClose={onClose} title="Onboard agent" widthClass="max-w-[500px]">
      <div className="space-y-4">
        <div className="text-sm text-[var(--text-secondary)] leading-relaxed">
          Scaffold workflow rules for <strong>{projectName}</strong>. This writes workflow rules to{" "}
          <code>{selectedAgent.path}</code> (and <code>KONTEXTA.md</code>) in the project root.
        </div>

        <div className="space-y-2">
          <label className="block text-[10px] font-bold text-[var(--text-secondary)] tracking-widest uppercase">Target agent</label>
          <select
            value={targetAgent}
            onChange={(e) => setTargetAgent(e.target.value)}
            className="w-full bg-[var(--bg-secondary)] border border-[var(--border)] rounded px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-amber-accent/50 cursor-pointer"
          >
            {AGENTS.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
        </div>

        {targetAgent === "aider" && (
          <div className="p-3 bg-amber-500/5 border border-amber-500/20 rounded text-[11px] text-amber-600 dark:text-amber-400 leading-normal">
            <strong>Aider note:</strong> Integration is file-based. After onboarding, ensure your <code>.aider.conf.yml</code> reads the new file.
          </div>
        )}

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-md"
            disabled={loading}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleOnboard}
            disabled={loading}
            className="btn btn-md min-w-[140px]"
          >
            {loading ? "Onboarding…" : "Onboard agent"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

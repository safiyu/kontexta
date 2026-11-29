"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BookText, Bot, CalendarClock, Hammer, Server, Settings } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { ToolsSection } from "@/app/docs/tools/tools-section";
import { InstallSection } from "@/app/docs/install/install-section";
import { AgentsPanel } from "@/components/agents/agents-panel";
import { BuilderSection } from "@/app/docs/builder/builder-section";
import { JournalPanel } from "@/app/docs/journal/journal-panel";

export type Tab = "tools" | "install" | "agents" | "builder" | "journal";

interface NavGroup {
  heading: string;
  items: { id: Tab; label: string; icon: ReactNode }[];
}

const GROUPS: NavGroup[] = [
  {
    heading: "Setup",
    items: [
      { id: "install", label: "MCP Server Config", icon: <Server className="w-4 h-4 shrink-0" aria-hidden /> },
      { id: "agents", label: "Agents", icon: <Bot className="w-4 h-4 shrink-0" aria-hidden /> },
    ],
  },
  {
    heading: "Automation",
    items: [
      { id: "journal", label: "Journal Config", icon: <CalendarClock className="w-4 h-4 shrink-0" aria-hidden /> },
      { id: "builder", label: "Hands Tools", icon: <Hammer className="w-4 h-4 shrink-0" aria-hidden /> },
    ],
  },
  {
    heading: "Reference",
    items: [
      { id: "tools", label: "MCP Documentation", icon: <BookText className="w-4 h-4 shrink-0" aria-hidden /> },
    ],
  },
];

interface DocsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: Tab;
}

export function DocsModal({ open, onClose, initialTab }: DocsModalProps) {
  const [tab, setTab] = useState<Tab>("install");
  useEffect(() => { if (open && initialTab) setTab(initialTab); }, [open, initialTab]);

  const activeLabel = GROUPS.flatMap((g) => g.items).find((i) => i.id === tab)?.label ?? "";

  return (
    <Dialog open={open} onClose={onClose} title="Kontexta configuration" widthClass="max-w-6xl" hideHeader>
      <div className="-m-5 flex flex-col h-[85vh] overflow-hidden text-[var(--text-secondary)]">
        <div className="px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-secondary)]/80 pr-12 shrink-0 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            <span className="text-sm font-bold text-[var(--text-primary)] font-title">Configure Kontexta</span>
          </div>
          <span className="text-xs font-medium text-[var(--text-tertiary)] truncate">{activeLabel}</span>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          <aside className="md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-[var(--border)] bg-[var(--bg-secondary)]/50 flex flex-col">
            <div
              role="tablist"
              aria-label="Configuration sections"
              className="p-2.5 flex md:flex-col gap-3 overflow-x-auto md:overflow-y-auto"
            >
              {GROUPS.map((group) => (
                <div key={group.heading} className="flex md:flex-col gap-1 shrink-0">
                  <div className="hidden md:block px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-tertiary)]">
                    {group.heading}
                  </div>
                  {group.items.map((t) => {
                    const active = tab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setTab(t.id)}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                          active
                            ? "bg-[var(--accent-soft)] text-[var(--text-primary)] font-semibold border border-[var(--border-strong)]"
                            : "text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-tertiary)]/60 hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className={active ? "text-[var(--accent)]" : "opacity-75"}>{t.icon}</span>
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </aside>

          <div key={tab} className="flex-1 overflow-auto p-6 bg-[var(--bg-primary)] animate-fade-in">
            {tab === "tools" && <ToolsSection />}
            {tab === "install" && <InstallSection />}
            {tab === "agents" && <AgentsPanel />}
            {tab === "builder" && <BuilderSection />}
            {tab === "journal" && <JournalPanel />}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

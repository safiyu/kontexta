import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import open from 'open';
import { commandExistsOnPath, runSkill, type SkillAgentId } from './skill.js';
import { runConnectCapture } from './connect.js';
import { runHooks } from './hooks.js';
import { runDoctor } from './doctor.js';
import { runStart } from './start.js';
import { resolveDataDir } from './util/data-dir.js';

export type SetupMode = 'auto' | 'mcp' | 'skill';

export interface DetectedAgent {
  id: string;
  label: string;
  mcpInstallable: boolean;
  hooksSupported: boolean;
  skillTarget?: SkillAgentId;
}

interface AgentProbe {
  id: string;
  label: string;
  mcpInstallable: boolean;
  hooksSupported: boolean;
  skillTarget?: SkillAgentId;
  paths: (home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => string[];
  bins?: string[];
}

interface McpOutcome {
  agent: string;
  ok: boolean;
  changed?: boolean;
  path?: string;
  error?: string;
  notes?: string[];
}

const AGENT_PROBES: readonly AgentProbe[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    mcpInstallable: true,
    hooksSupported: true,
    skillTarget: 'claude',
    paths: (home) => [join(home, '.claude'), join(home, '.claude.json')],
    bins: ['claude'],
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    mcpInstallable: true,
    hooksSupported: false,
    paths: (home, platform, env) =>
      platform === 'darwin'
        ? [join(home, 'Library', 'Application Support', 'Claude')]
        : platform === 'win32'
          ? [join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Claude')]
          : [join(home, '.config', 'Claude')],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    mcpInstallable: true,
    hooksSupported: true,
    skillTarget: 'cursor',
    paths: (home) => [join(home, '.cursor')],
    bins: ['cursor'],
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    mcpInstallable: true,
    hooksSupported: true,
    paths: (home) => [join(home, '.codeium', 'windsurf'), join(home, '.windsurf')],
  },
  {
    id: 'codex',
    label: 'Codex CLI',
    mcpInstallable: true,
    hooksSupported: true,
    skillTarget: 'agents',
    paths: (home) => [join(home, '.codex')],
    bins: ['codex'],
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    mcpInstallable: true,
    hooksSupported: true,
    skillTarget: 'gemini',
    paths: (home) => [join(home, '.gemini', 'settings.json'), join(home, '.gemini', 'GEMINI.md')],
    bins: ['gemini'],
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    mcpInstallable: true,
    hooksSupported: true,
    skillTarget: 'antigravity',
    paths: (home) => [join(home, '.gemini', 'antigravity')],
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    mcpInstallable: true,
    hooksSupported: true,
    skillTarget: 'copilot',
    paths: (home) => [join(home, '.copilot')],
  },
  {
    id: 'vscode',
    label: 'VS Code',
    mcpInstallable: true,
    hooksSupported: false,
    skillTarget: 'copilot',
    paths: (home) => [join(home, '.vscode')],
    bins: ['code'],
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    mcpInstallable: true,
    hooksSupported: true,
    paths: (home) => [join(home, '.config', 'opencode')],
    bins: ['opencode'],
  },
  {
    id: 'cline',
    label: 'Cline',
    mcpInstallable: true,
    hooksSupported: true,
    paths: (home) => [join(home, '.cline')],
  },
  {
    id: 'kiro',
    label: 'Kiro',
    mcpInstallable: true,
    hooksSupported: false,
    paths: (home) => [join(home, '.kiro')],
  },
  {
    id: 'zed',
    label: 'Zed',
    mcpInstallable: true,
    hooksSupported: false,
    paths: (home) => [join(home, '.config', 'zed')],
  },
  {
    id: 'continue',
    label: 'Continue',
    mcpInstallable: true,
    hooksSupported: false,
    paths: (home) => [join(home, '.continue')],
  },
  {
    id: 'kilo-code',
    label: 'Kilo Code',
    mcpInstallable: true,
    hooksSupported: false,
    paths: (home) => [join(home, '.kilo-code'), join(home, '.kilocode')],
  },
  {
    id: 'hermes',
    label: 'Hermes',
    mcpInstallable: true,
    hooksSupported: true,
    paths: (home) => [join(home, '.hermes')],
  },
];

const AGENT_ID_ALIASES: Record<string, string> = {
  claude: 'claude-code',
  agents: 'codex',
  'gemini-cli': 'gemini',
};

const SKILL_ALIASES: Record<string, SkillAgentId> = {
  claude: 'claude',
  'claude-code': 'claude',
  agents: 'agents',
  codex: 'agents',
  cursor: 'cursor',
  gemini: 'gemini',
  'gemini-cli': 'gemini',
  antigravity: 'antigravity',
  copilot: 'copilot',
  vscode: 'copilot',
};

const HELP = `kontexta setup — guided first-time onboarding (auto-discover agents, MCP or No-MCP Skill, dashboard)

Usage:
  kontexta setup [--mode auto|mcp|skill] [--no-mcp|--skill] [--agent a,b] [--no-start] [--no-open] [--yes]

Options:
  --mode <m>      Setup mode: auto (prompt if interactive, MCP with Skill fallback), mcp, or skill.
  --no-mcp        Alias for --mode skill (for orgs that block custom MCP servers).
  --skill         Alias for --mode skill.
  --agent <list>  Comma-separated agent ids to configure instead of auto-detection.
  --no-start      Skip starting the web dashboard after connecting agents.
  --no-open       Start the dashboard without automatically opening the browser.
  --yes           Non-interactive mode (accept defaults).
  --help, -h      Show this help.
`;

export function normalizeAgentId(raw: string): string {
  const norm = raw.trim().toLowerCase();
  return AGENT_ID_ALIASES[norm] ?? norm;
}

export function detectInstalledAgents(
  home: string = process.env.HOME || process.env.USERPROFILE || homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  opts?: { checkBins?: boolean },
): DetectedAgent[] {
  const checkBins = opts?.checkBins ?? true;
  const found: DetectedAgent[] = [];
  for (const probe of AGENT_PROBES) {
    const hasPath = probe.paths(home, platform, env).some((p) => existsSync(p));
    const hasBin = checkBins && (probe.bins ?? []).some((b) => commandExistsOnPath(b));
    if (hasPath || hasBin) {
      found.push({
        id: probe.id,
        label: probe.label,
        mcpInstallable: probe.mcpInstallable,
        hooksSupported: probe.hooksSupported,
        skillTarget: probe.skillTarget,
      });
    }
  }
  return found;
}

function parseSetupArgs(argv: string[]): {
  help: boolean;
  mode: SetupMode;
  agentCsv?: string;
  noStart: boolean;
  noOpen: boolean;
  yes: boolean;
} {
  let help = false;
  let mode: SetupMode = 'auto';
  let agentCsv: string | undefined;
  let noStart = false;
  let noOpen = false;
  let yes = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      help = true;
    } else if (a === '--no-mcp' || a === '--skill') {
      mode = 'skill';
    } else if (a === '--mode' || a.startsWith('--mode=')) {
      const val = a === '--mode' ? argv[++i] : a.slice('--mode='.length);
      if (val !== 'auto' && val !== 'mcp' && val !== 'skill') {
        throw new Error(`Invalid --mode '${val ?? ''}' (expected auto, mcp, or skill)`);
      }
      mode = val;
    } else if (a === '--agent' || a.startsWith('--agent=')) {
      const val = a === '--agent' ? argv[++i] : a.slice('--agent='.length);
      if (!val || val.startsWith('-')) {
        throw new Error('--agent requires a comma-separated list of agent ids');
      }
      agentCsv = val;
    } else if (a === '--no-start') {
      noStart = true;
    } else if (a === '--no-open') {
      noOpen = true;
    } else if (a === '--yes' || a === '-y') {
      yes = true;
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }

  return { help, mode, agentCsv, noStart, noOpen, yes };
}

function mapSkillTargets(agentIds: string[], fallbackToAuto: boolean): string | null {
  const targets = new Set<SkillAgentId>();
  for (const raw of agentIds) {
    const mapped = SKILL_ALIASES[raw.trim().toLowerCase()];
    if (mapped) targets.add(mapped);
  }
  if (targets.size > 0) return [...targets].join(',');
  return fallbackToAuto ? 'auto' : null;
}

async function promptMode(): Promise<'mcp' | 'skill'> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    process.stdout.write('\nHow would you like to connect your AI agents?\n');
    process.stdout.write('  [1] Native MCP Server (recommended)\n');
    process.stdout.write('  [2] Agent Skill only (for orgs that block custom MCP servers)\n');
    const ans = (await rl.question('Choose [1/2] (default 1): ')).trim();
    return ans === '2' || ans.toLowerCase() === 'skill' ? 'skill' : 'mcp';
  } finally {
    rl.close();
  }
}

async function isDashboardHealthy(port: number): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: ctrl.signal });
      return res.status === 200;
    } finally {
      clearTimeout(t);
    }
  } catch {
    return false;
  }
}

async function installSkillFallback(skillSpec: string): Promise<number> {
  process.stdout.write(`\nInstalling zero-daemon Agent Skill (targets: ${skillSpec})...\n`);
  const code = await runSkill(['install', '--agent', skillSpec, '--with-hooks', '--force']);
  if (code !== 0) return code;
  process.stdout.write('\nVerifying No-MCP Skill setup...\n');
  await runDoctor(['--skill']);
  process.stdout.write('\nTip: Run `kontexta rules --write` inside any project folder so agents automatically use Kontexta.\n');
  return 0;
}

export async function runSetup(argv: string[]): Promise<number> {
  let opts: ReturnType<typeof parseSetupArgs>;
  try {
    opts = parseSetupArgs(argv);
  } catch (e: any) {
    process.stderr.write(`${e?.message ?? e}\n${HELP}`);
    return 1;
  }
  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }

  process.stdout.write('Kontexta Setup\n==============\n\n');

  // Step 1: Discover installed agents
  const detected = detectInstalledAgents();
  const explicitIds = opts.agentCsv
    ? [...new Set(opts.agentCsv.split(',').map(normalizeAgentId).filter(Boolean))]
    : null;

  let mcpIds: string[];
  let skillSpec: string;

  if (explicitIds) {
    process.stdout.write(`Using specified agents: ${explicitIds.join(', ')}\n`);
    mcpIds = explicitIds;
    skillSpec = mapSkillTargets(explicitIds, true) ?? 'auto';
  } else if (detected.length > 0) {
    process.stdout.write(`Detected ${detected.length} installed AI agent${detected.length === 1 ? '' : 's'}:\n`);
    for (const a of detected) {
      process.stdout.write(`  - ${a.label} (${a.id})\n`);
    }
    mcpIds = detected.filter((a) => a.mcpInstallable).map((a) => a.id);
    skillSpec = mapSkillTargets(detected.map((a) => a.skillTarget ?? a.id), true) ?? 'auto';
  } else {
    process.stdout.write('No existing AI agent configs detected yet — will fall back to default skill targets if needed.\n');
    mcpIds = [];
    skillSpec = 'auto';
  }

  // Step 2: Choose MCP vs No-MCP Skill mode
  let chosenMode: 'mcp' | 'skill';
  if (opts.mode === 'auto') {
    chosenMode = process.stdin.isTTY && !opts.yes ? await promptMode() : 'mcp';
  } else {
    chosenMode = opts.mode;
  }

  if (chosenMode === 'skill') {
    const code = await installSkillFallback(skillSpec);
    if (code !== 0) return code;
  } else if (mcpIds.length === 0) {
    process.stdout.write('\nNo MCP-installable agents detected — installing zero-daemon Agent Skill fallback.\n');
    const code = await installSkillFallback(skillSpec);
    if (code !== 0) return code;
  } else {
    process.stdout.write(`\nConnecting native MCP server to: ${mcpIds.join(', ')}...\n`);
    let outcomes: McpOutcome[] = [];
    try {
      const res = runConnectCapture(['install', '--agent', mcpIds.join(','), '--json']);
      if (res.stderr.trim()) {
        process.stderr.write(`${res.stderr.trim()}\n`);
      }
      const parsed = JSON.parse(res.stdout);
      if (Array.isArray(parsed)) {
        outcomes = parsed;
      } else {
        throw new Error('Unexpected connect output');
      }
    } catch (e: any) {
      process.stderr.write(`MCP connect failed: ${e?.message ?? e}\n`);
      outcomes = mcpIds.map((id) => ({ agent: id, ok: false, error: 'connect install failed' }));
    }

    const succeededIds: string[] = [];
    const failedIds: string[] = [];
    for (const o of outcomes) {
      if (o.ok) {
        succeededIds.push(o.agent);
        process.stdout.write(`  ✓ ${o.agent}: ${o.changed ? 'connected' : 'already up to date'}${o.path ? ` (${o.path})` : ''}\n`);
      } else {
        failedIds.push(o.agent);
        process.stdout.write(`  ✗ ${o.agent}: ${o.error ?? 'failed'}\n`);
      }
      for (const n of o.notes ?? []) {
        process.stdout.write(`    note: ${n}\n`);
      }
    }

    // Enable ALL succeeded MCP agents in DB (including non-hook agents so UI & reconcile stay in sync).
    for (const id of succeededIds) {
      try {
        await runHooks(['enable', id]);
      } catch {
        // Hooks enable is best-effort
      }
    }

    // Fall back to Agent Skill ONLY for agents whose native MCP install failed.
    if (failedIds.length > 0) {
      const failedSkillTargets = mapSkillTargets(failedIds, false);
      if (failedSkillTargets) {
        process.stdout.write(
          `\nFalling back to zero-daemon Agent Skill for failed MCP target(s): ${failedIds.join(', ')}...\n`,
        );
        const code = await installSkillFallback(failedSkillTargets);
        if (code !== 0 && succeededIds.length === 0) return code;
      } else if (succeededIds.length === 0) {
        process.stdout.write('\nNo MCP installs succeeded — installing zero-daemon Agent Skill fallback.\n');
        const code = await installSkillFallback(skillSpec);
        if (code !== 0) return code;
      }
    }
  }

  // Step 3: Launch Web UI for master password & profile onboarding (only jump to Profile wizard if no profile exists yet)
  if (opts.noStart) {
    process.stdout.write('\nSetup complete! Start the dashboard anytime with: kontexta start\n');
    return 0;
  }

  const hasProfile = existsSync(join(resolveDataDir().path, 'knowledge', 'profile.md'));
  const openPath = hasProfile ? '' : '/?setup=profile';

  const rawPort = process.env.PORT;
  const port = rawPort && /^\d+$/.test(rawPort) ? Number(rawPort) : 23002;
  if (await isDashboardHealthy(port)) {
    const url = `http://127.0.0.1:${port}${openPath}`;
    process.stdout.write(`\nKontexta is already running — open ${url}\n`);
    if (!opts.noOpen && !process.env.KONTEXTA_NO_OPEN) {
      try { await open(url); } catch { /* headless env */ }
    }
    return 0;
  }

  process.stdout.write(
    hasProfile
      ? '\nStarting Kontexta dashboard...\n'
      : '\nStarting Kontexta dashboard — set your master password and complete your profile in the browser...\n',
  );
  await runStart({ openPath, noOpen: opts.noOpen, skipReconcile: true });
  return 0;
}

import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { runTool } from './tool.js';

export type SkillAgentId = 'claude' | 'agents' | 'cursor' | 'gemini' | 'antigravity' | 'copilot';

export interface SkillTargetSpec {
  id: SkillAgentId;
  label: string;
  aliases: string[];
  rulesFile: string;
  supportsSessionHook: boolean;
  /** Seconds for Claude Code (`timeout`), omitted where agents use ms or unsupported schemas (Gemini CLI). */
  hookTimeout?: number;
  userSkillDir: (home: string) => string;
  projectSkillDir: (cwd: string) => string;
  detectDir: (home: string, cwd: string, project: boolean) => string;
  hookSettingsPath?: (home: string, cwd: string, project: boolean) => string;
}

export const SKILL_SESSION_HOOK_MARKER = '--hook-source kontexta-skill';
export const LEGACY_SKILL_SESSION_HOOK_MARKER = '# kontexta-skill-session-start';

export const SKILL_TARGETS: readonly SkillTargetSpec[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    aliases: ['claude-code'],
    rulesFile: 'CLAUDE.md',
    supportsSessionHook: true,
    hookTimeout: 10,
    userSkillDir: (home) => join(home, '.claude', 'skills', 'kontexta'),
    projectSkillDir: (cwd) => join(cwd, '.claude', 'skills', 'kontexta'),
    detectDir: (home, cwd, project) => (project ? join(cwd, '.claude') : join(home, '.claude')),
    hookSettingsPath: (home, cwd, project) =>
      project ? join(cwd, '.claude', 'settings.json') : join(home, '.claude', 'settings.json'),
  },
  {
    id: 'agents',
    label: 'Codex / Open Agents',
    aliases: ['codex'],
    rulesFile: 'AGENTS.md',
    supportsSessionHook: false,
    userSkillDir: (home) => join(home, '.agents', 'skills', 'kontexta'),
    projectSkillDir: (cwd) => join(cwd, '.agents', 'skills', 'kontexta'),
    detectDir: (home, cwd, project) => (project ? join(cwd, '.agents') : join(home, '.agents')),
  },
  {
    id: 'cursor',
    label: 'Cursor',
    aliases: [],
    rulesFile: 'AGENTS.md',
    supportsSessionHook: false,
    userSkillDir: (home) => join(home, '.cursor', 'skills', 'kontexta'),
    projectSkillDir: (cwd) => join(cwd, '.cursor', 'skills', 'kontexta'),
    detectDir: (home, cwd, project) => (project ? join(cwd, '.cursor') : join(home, '.cursor')),
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    aliases: ['gemini-cli'],
    rulesFile: 'GEMINI.md',
    supportsSessionHook: true,
    userSkillDir: (home) => join(home, '.gemini', 'skills', 'kontexta'),
    projectSkillDir: (cwd) => join(cwd, '.gemini', 'skills', 'kontexta'),
    detectDir: (home, cwd, project) => (project ? join(cwd, '.gemini') : join(home, '.gemini')),
    hookSettingsPath: (home, cwd, project) =>
      project ? join(cwd, '.gemini', 'settings.json') : join(home, '.gemini', 'settings.json'),
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    aliases: [],
    rulesFile: 'AGENTS.md',
    supportsSessionHook: false,
    userSkillDir: (home) => join(home, '.gemini', 'antigravity', 'skills', 'kontexta'),
    projectSkillDir: (cwd) => join(cwd, '.agents', 'skills', 'kontexta'),
    detectDir: (home, cwd, project) =>
      project ? join(cwd, '.agents') : join(home, '.gemini', 'antigravity'),
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    aliases: ['vscode'],
    rulesFile: join('.github', 'copilot-instructions.md'),
    supportsSessionHook: false,
    userSkillDir: (home) => join(home, '.copilot', 'skills', 'kontexta'),
    projectSkillDir: (cwd) => join(cwd, '.github', 'skills', 'kontexta'),
    detectDir: (home, cwd, project) => (project ? join(cwd, '.github') : join(home, '.copilot')),
  },
];

const HELP = `kontexta skill — install the zero-daemon kontexta agent skill (no-MCP mode)

Usage:
  kontexta skill install [--agent claude|agents|cursor|gemini|antigravity|copilot|auto|all] [--project] [--force] [--with-rules] [--with-hooks]
  kontexta skill status [--project]
  kontexta skill uninstall [--agent claude|agents|cursor|gemini|antigravity|copilot|auto|all] [--project]

Options:
  --agent <list>  Comma-separated targets, 'auto' (detected), or 'all'. Default: claude.
  --project       Install into the current project directory instead of user home.
  --force         Overwrite existing installs.
  --with-rules    Write/refresh the versioned rules block in each target's instructions file.
  --with-hooks    Install a SessionStart hook (Claude Code & Gemini CLI) that injects \`kontexta context --compact\`.
`;

function effectiveHome(): string {
  return process.env.HOME || process.env.USERPROFILE || homedir();
}

export function commandExistsOnPath(cmd: string): boolean {
  const pathEnv = process.env.PATH ?? '';
  const sep = process.platform === 'win32' ? ';' : ':';
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  for (const dir of pathEnv.split(sep).filter(Boolean)) {
    for (const ext of exts) {
      if (existsSync(join(dir, cmd + ext))) return true;
    }
  }
  return false;
}

function quoteShellArg(s: string): string {
  if (process.platform === 'win32') {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return `"${s.replace(/(["$`\\])/g, '\\$1')}"`;
}

function sessionHookCommand(): string {
  if (commandExistsOnPath('kontexta')) {
    return `kontexta context --compact ${SKILL_SESSION_HOOK_MARKER}`;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const cliEntry = resolve(here, 'index.js');
  return `${quoteShellArg(process.execPath)} ${quoteShellArg(cliEntry)} context --compact ${SKILL_SESSION_HOOK_MARKER}`;
}

export function resolveSkillSource(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // Installed layout: <global>/node_modules/kontexta/{dist,skills}/…
  const bundled = resolve(here, '..', 'skills', 'kontexta');
  if (existsSync(bundled)) return bundled;
  // Dev layout: monorepo root at <repo>/skills/kontexta.
  const dev = resolve(here, '..', '..', '..', 'skills', 'kontexta');
  if (existsSync(dev)) return dev;
  throw new Error(
    'kontexta skill files not found. In dev, run `node packages/cli/scripts/pack-bundle.mjs` first, or install from a published build.',
  );
}

function findTarget(token: string): SkillTargetSpec | undefined {
  const norm = token.trim().toLowerCase();
  return SKILL_TARGETS.find((t) => t.id === norm || t.aliases.includes(norm));
}

export function resolveAgentTargets(spec: string | undefined, home: string, cwd: string, project: boolean): SkillTargetSpec[] {
  const raw = (spec ?? 'claude').trim();
  if (!raw) throw new Error('--agent requires a value');

  const items = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const chosen: SkillTargetSpec[] = [];
  const seen = new Set<SkillAgentId>();

  const add = (t: SkillTargetSpec) => {
    if (!seen.has(t.id)) {
      seen.add(t.id);
      chosen.push(t);
    }
  };

  for (const item of items) {
    const lower = item.toLowerCase();
    if (lower === 'all') {
      for (const t of SKILL_TARGETS) add(t);
    } else if (lower === 'auto') {
      let matchedAny = false;
      for (const t of SKILL_TARGETS) {
        if (existsSync(t.detectDir(home, cwd, project))) {
          add(t);
          matchedAny = true;
        }
      }
      if (!matchedAny) {
        add(SKILL_TARGETS[0]); // claude
        add(SKILL_TARGETS[1]); // agents
      }
    } else {
      const target = findTarget(item);
      if (!target) {
        throw new Error(`Unknown agent: ${item} (valid: ${SKILL_TARGETS.map((t) => t.id).join(', ')}, auto, all)`);
      }
      add(target);
    }
  }
  return chosen;
}

type HookGroup = { matcher?: string; hooks?: Array<{ type?: string; command?: unknown; timeout?: number }> };

function isSkillHookCommand(cmd: unknown): boolean {
  return (
    typeof cmd === 'string' &&
    (cmd.includes(SKILL_SESSION_HOOK_MARKER) || cmd.includes(LEGACY_SKILL_SESSION_HOOK_MARKER))
  );
}

function readSettingsJson(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').trim();
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e: any) {
    throw new Error(`Malformed JSON in ${filePath}: ${e?.message ?? e}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`);
  }
  return parsed as Record<string, unknown>;
}

function danglingLinkTarget(filePath: string): string | null {
  try {
    if (!lstatSync(filePath).isSymbolicLink()) return null;
    const t = readlinkSync(filePath);
    return isAbsolute(t) ? t : resolve(dirname(filePath), t);
  } catch {
    return null;
  }
}

function writeSettingsJson(filePath: string, data: Record<string, unknown>): void {
  const exists = existsSync(filePath);
  const real = exists ? realpathSync(filePath) : danglingLinkTarget(filePath) ?? filePath;
  const mode = exists ? statSync(real).mode & 0o777 : 0o644;
  mkdirSync(dirname(real), { recursive: true });
  const tmp = `${real}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode });
    try { chmodSync(tmp, mode); } catch { /* ignore on Windows / restricted FS */ }
    renameSync(tmp, real);
  } catch (e) {
    try { unlinkSync(tmp); } catch {}
    throw e;
  }
}

function validateSessionHookSettings(settingsPath: string): Record<string, unknown> {
  const cfg = readSettingsJson(settingsPath);
  const existingHooks = cfg.hooks;
  if (existingHooks !== undefined && (typeof existingHooks !== 'object' || existingHooks === null || Array.isArray(existingHooks))) {
    throw new Error(`"hooks" in ${settingsPath} is not a JSON object`);
  }
  const currentList = (existingHooks as Record<string, unknown> | undefined)?.SessionStart;
  if (currentList !== undefined && !Array.isArray(currentList)) {
    throw new Error(`"hooks.SessionStart" in ${settingsPath} is not an array`);
  }
  return cfg;
}

export function installSessionStartHook(settingsPath: string, timeoutSeconds?: number): 'installed' | 'updated' | 'unchanged' {
  const cfg = validateSessionHookSettings(settingsPath);
  const hooksObj: Record<string, unknown> = cfg.hooks ? { ...(cfg.hooks as Record<string, unknown>) } : {};
  const command = sessionHookCommand();
  const prevGroups = (hooksObj.SessionStart as HookGroup[] | undefined) ?? [];
  let hadOwned = false;
  let sameEntry = false;

  const cleaned = prevGroups
    .map((g) => {
      if (!g || !Array.isArray(g.hooks)) return g;
      const kept = g.hooks.filter((h) => {
        if (isSkillHookCommand(h?.command)) {
          hadOwned = true;
          if (h?.command === command && h?.timeout === timeoutSeconds) {
            sameEntry = true;
          }
          return false;
        }
        return true;
      });
      return { ...g, hooks: kept };
    })
    .filter((g) => !g || !Array.isArray(g.hooks) || g.hooks.length > 0);

  if (hadOwned && sameEntry) {
    return 'unchanged';
  }

  const hookEntry: { type: 'command'; command: string; timeout?: number } = { type: 'command', command };
  if (timeoutSeconds !== undefined) {
    hookEntry.timeout = timeoutSeconds;
  }
  const newGroup: HookGroup = { hooks: [hookEntry] };
  hooksObj.SessionStart = [...cleaned, newGroup];
  writeSettingsJson(settingsPath, { ...cfg, hooks: hooksObj });
  return hadOwned ? 'updated' : 'installed';
}

export function uninstallSessionStartHook(settingsPath: string): boolean {
  if (!existsSync(settingsPath)) return false;
  const cfg = readSettingsJson(settingsPath);
  const existingHooks = cfg.hooks as Record<string, unknown> | undefined;
  if (!existingHooks || !Array.isArray(existingHooks.SessionStart)) return false;

  let removed = false;
  const nextSession = (existingHooks.SessionStart as HookGroup[])
    .map((g) => {
      if (!g || !Array.isArray(g.hooks)) return g;
      const kept = g.hooks.filter((h) => {
        if (isSkillHookCommand(h?.command)) {
          removed = true;
          return false;
        }
        return true;
      });
      return { ...g, hooks: kept };
    })
    .filter((g) => !g || !Array.isArray(g.hooks) || g.hooks.length > 0);

  if (!removed) return false;

  const hooksObj: Record<string, unknown> = { ...existingHooks };
  if (nextSession.length > 0) hooksObj.SessionStart = nextSession;
  else delete hooksObj.SessionStart;

  const nextCfg: Record<string, unknown> = { ...cfg };
  if (Object.keys(hooksObj).length > 0) nextCfg.hooks = hooksObj;
  else delete nextCfg.hooks;

  writeSettingsJson(settingsPath, nextCfg);
  return true;
}

export function hasSessionStartHook(settingsPath: string): boolean {
  try {
    const cfg = readSettingsJson(settingsPath);
    const list = (cfg.hooks as Record<string, unknown> | undefined)?.SessionStart;
    if (!Array.isArray(list)) return false;
    return (list as HookGroup[]).some((g) => (g?.hooks ?? []).some((h) => isSkillHookCommand(h?.command)));
  } catch {
    return false;
  }
}

interface ParsedSkillFlags {
  project: boolean;
  force: boolean;
  withRules: boolean;
  withHooks: boolean;
  agent?: string;
}

function parseSkillFlags(flags: string[], allowedBooleans: Set<string>, allowAgent: boolean): ParsedSkillFlags {
  const out: ParsedSkillFlags = { project: false, force: false, withRules: false, withHooks: false };
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i];
    if (allowAgent && (f === '--agent' || f.startsWith('--agent='))) {
      const val = f === '--agent' ? flags[++i] : f.slice('--agent='.length);
      if (!val || val.startsWith('-')) {
        throw new Error('--agent requires a value');
      }
      out.agent = val;
      continue;
    }
    if (!allowedBooleans.has(f)) {
      throw new Error(`Unknown option: ${f}`);
    }
    if (f === '--project') out.project = true;
    else if (f === '--force') out.force = true;
    else if (f === '--with-rules') out.withRules = true;
    else if (f === '--with-hooks') out.withHooks = true;
  }
  return out;
}

function copySkillDir(src: string, dest: string): void {
  const baseDir = dirname(dest);
  mkdirSync(baseDir, { recursive: true });
  const staging = join(baseDir, `.kontexta.tmp-${process.pid}-${randomBytes(6).toString('hex')}`);
  try {
    cpSync(src, staging, {
      recursive: true,
      filter: (p) => !/(^|[\\/])__pycache__([\\/]|$)/.test(p),
    });
    rmSync(dest, { recursive: true, force: true });
    renameSync(staging, dest);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  const script = join(dest, 'scripts', 'kxta.py');
  if (existsSync(script)) {
    try { chmodSync(script, 0o755); } catch { /* ignore on Windows / read-only FS */ }
  }
}

export async function runSkill(argv: string[]): Promise<number> {
  const sub = argv[0];
  if (!sub || sub === '--help' || sub === '-h') {
    process.stdout.write(HELP);
    return sub ? 0 : 1;
  }

  const home = effectiveHome();
  const cwd = process.cwd();

  if (sub === 'status') {
    let parsed: ParsedSkillFlags;
    try {
      parsed = parseSkillFlags(argv.slice(1), new Set(['--project']), false);
    } catch (e: any) {
      process.stderr.write(`${e?.message ?? e}\n${HELP}`);
      return 1;
    }
    const cliReady = commandExistsOnPath('kontexta');
    process.stdout.write(`CLI binary on PATH: ${cliReady ? 'yes (kontexta)' : 'no (will use fallback path if needed)'}\n`);
    for (const t of SKILL_TARGETS) {
      const dest = parsed.project ? t.projectSkillDir(cwd) : t.userSkillDir(home);
      const installed = existsSync(join(dest, 'SKILL.md'));
      const hookPath = t.hookSettingsPath?.(home, cwd, parsed.project);
      const hookInfo = t.supportsSessionHook && hookPath
        ? `, SessionStart hook: ${hasSessionStartHook(hookPath) ? 'installed' : 'not installed'}`
        : '';
      process.stdout.write(
        `${installed ? '[x]' : '[ ]'} ${t.id.padEnd(12)} ${installed ? dest : `not installed (${dest})`}${hookInfo}\n`,
      );
    }
    return 0;
  }

  if (sub === 'uninstall') {
    let parsed: ParsedSkillFlags;
    let targets: SkillTargetSpec[];
    try {
      parsed = parseSkillFlags(argv.slice(1), new Set(['--project']), true);
      targets = resolveAgentTargets(parsed.agent, home, cwd, parsed.project);
    } catch (e: any) {
      process.stderr.write(`${e?.message ?? e}\n${HELP}`);
      return 1;
    }
    const visitedPaths = new Set<string>();
    const visitedHooks = new Set<string>();
    let hadError = false;
    for (const t of targets) {
      const dest = parsed.project ? t.projectSkillDir(cwd) : t.userSkillDir(home);
      if (!visitedPaths.has(dest)) {
        visitedPaths.add(dest);
        if (existsSync(dest)) {
          rmSync(dest, { recursive: true, force: true });
          process.stdout.write(`Removed ${t.id} skill → ${dest}\n`);
        } else {
          process.stdout.write(`${t.id}: not installed (${dest})\n`);
        }
      }
      const hookPath = t.hookSettingsPath?.(home, cwd, parsed.project);
      if (hookPath && !visitedHooks.has(hookPath)) {
        visitedHooks.add(hookPath);
        try {
          if (uninstallSessionStartHook(hookPath)) {
            process.stdout.write(`Removed SessionStart hook from ${hookPath}\n`);
          }
        } catch (e: any) {
          hadError = true;
          process.stderr.write(`Warning: failed to update ${hookPath}: ${e?.message ?? e}\n`);
        }
      }
    }
    return hadError ? 1 : 0;
  }

  if (sub !== 'install') {
    process.stderr.write(`Unknown skill subcommand: ${sub}\n${HELP}`);
    return 1;
  }

  let parsed: ParsedSkillFlags;
  let targets: SkillTargetSpec[];
  try {
    parsed = parseSkillFlags(
      argv.slice(1),
      new Set(['--project', '--force', '--with-rules', '--with-hooks']),
      true,
    );
    targets = resolveAgentTargets(parsed.agent, home, cwd, parsed.project);
  } catch (e: any) {
    process.stderr.write(`${e?.message ?? e}\n${HELP}`);
    return 1;
  }

  const destEntries: Array<{ target: SkillTargetSpec; dest: string }> = [];
  const seenDest = new Set<string>();
  for (const t of targets) {
    const dest = parsed.project ? t.projectSkillDir(cwd) : t.userSkillDir(home);
    if (!seenDest.has(dest)) {
      seenDest.add(dest);
      destEntries.push({ target: t, dest });
    }
  }

  if (!parsed.force) {
    for (const { dest } of destEntries) {
      if (existsSync(dest)) {
        process.stderr.write(
          `Skill already installed at ${dest}. Re-run with --force to overwrite.\n`,
        );
        return 1;
      }
    }
  }

  // Validate target hook config files BEFORE copying files so malformed JSON never leaves a partial install.
  const hookPlans: Array<{ target: SkillTargetSpec; hookPath: string }> = [];
  if (parsed.withHooks) {
    const seenHooks = new Set<string>();
    for (const t of targets) {
      const hookPath = t.hookSettingsPath?.(home, cwd, parsed.project);
      if (!t.supportsSessionHook || !hookPath || seenHooks.has(hookPath)) continue;
      seenHooks.add(hookPath);
      try {
        validateSessionHookSettings(hookPath);
      } catch (e: any) {
        process.stderr.write(`${e?.message ?? e}\n`);
        return 1;
      }
      hookPlans.push({ target: t, hookPath });
    }
  }

  const src = resolveSkillSource();
  for (const { target, dest } of destEntries) {
    copySkillDir(src, dest);
    process.stdout.write(`Installed kontexta skill (${target.id}) → ${dest}\n`);
  }

  for (const { target, hookPath } of hookPlans) {
    const status = installSessionStartHook(hookPath, target.hookTimeout);
    process.stdout.write(`SessionStart hook (${target.id}): ${status} → ${hookPath}\n`);
  }

  const hasCli = commandExistsOnPath('kontexta');
  if (parsed.withRules) {
    const seenRules = new Set<string>();
    for (const t of targets) {
      if (seenRules.has(t.rulesFile)) continue;
      seenRules.add(t.rulesFile);
      const code = await runTool(['rules', '--write', t.rulesFile, '--cmd', 'kontexta']);
      if (code !== 0) return code;
    }
    if (!hasCli) {
      process.stdout.write('Note: `kontexta` was not found on PATH; install `kontexta` globally so agents can run `kontexta ...` commands.\n');
    }
  }

  const primary = destEntries[0];
  if (targets.some((t) => t.id === 'claude')) {
    process.stdout.write('Start a new Claude Code session so the skill is picked up.\n');
  }
  if (hasCli) {
    process.stdout.write('Smoke test:\n  kontexta call projects_list \'{}\'\n');
    if (!parsed.withRules) {
      process.stdout.write('Teach the agent the bridge (run in your project root):\n  kontexta rules --write\n');
    }
    if (!parsed.withHooks && targets.some((t) => t.supportsSessionHook)) {
      process.stdout.write('Auto-inject session context on turn 1:\n  kontexta skill install --with-hooks --force\n');
    }
  } else {
    const py = process.platform === 'win32' ? 'python' : 'python3';
    const script = join(primary.dest, 'scripts', 'kxta.py');
    process.stdout.write(`Smoke test:\n  ${py} ${script} call projects_list '{}'\n`);
    if (!parsed.withRules) {
      process.stdout.write(`Teach the agent the bridge (run in your project root):\n  ${py} ${script} rules --write\n`);
    }
  }

  return 0;
}

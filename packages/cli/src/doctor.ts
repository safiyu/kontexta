import { createRequire } from 'node:module';
import { existsSync, readdirSync, statSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { resolveDataDir } from './util/data-dir.js';
import {
  SKILL_TARGETS,
  commandExistsOnPath,
  hasSessionStartHook,
} from './skill.js';
import { resolveToolEntry, runToolCapture } from './tool.js';

const require = createRequire(import.meta.url);

// packages/cli declares @puppeteer/browsers directly (never via kxta-publish, which is private/workspace-only and unreachable from a standalone npm install) so this Chromium bookkeeping is intentionally separate from apps/publish/src/render/html-export.ts's copy.
function chromiumCachePath(): string {
  return process.env.KONTEXTA_CHROMIUM_CACHE ?? join(homedir() || tmpdir(), '.cache', 'kontexta', 'chromium');
}

async function findInstalledChromium(cache: string): Promise<{ executablePath: string; buildId: string } | null> {
  const b: any = await import('@puppeteer/browsers');
  const installed: any[] = await b.getInstalledBrowsers({ cacheDir: cache });
  const found = installed.find((x) => x.browser === b.Browser.CHROMIUM && existsSync(x.executablePath));
  return found ? { executablePath: found.executablePath, buildId: found.buildId } : null;
}

type CheckResult = { name: string; ok: boolean; detail: string; informational?: boolean };

function checkNode(): CheckResult {
  const v = process.versions.node;
  const [major, minor] = v.split('.').map(Number);
  const ok = major > 22 || (major === 22 && minor >= 5);
  return { name: 'Node', ok, detail: `v${v}${ok ? '' : ' (required: >= 22.5)'}` };
}

function checkDataDir(): CheckResult {
  const r = resolveDataDir();
  return { name: 'Data dir', ok: true, detail: `${r.path} (source: ${r.source})` };
}

function checkHooks(): CheckResult {
  const { path } = resolveDataDir();
  const emitter = join(path, 'hooks', 'emit.mjs');
  if (!existsSync(emitter)) return { name: 'hooks', ok: true, informational: true, detail: 'not staged — enable an agent in the dashboard or run `kontexta hooks enable <agent>`' };
  const first = readFileSync(emitter, 'utf8').split('\n')[0];
  const m = first.match(/^\/\/ kontexta-hooks v(\S+)$/);
  return { name: 'hooks', ok: !!m, informational: true, detail: m ? `emitter v${m[1]} staged at ${emitter}` : `unrecognised emitter header at ${emitter}` };
}

function checkSqlite(): CheckResult {
  try {
    const { DatabaseSync } = require('node:sqlite');
    if (typeof DatabaseSync !== 'function') {
      return { name: 'node:sqlite', ok: false, detail: 'FAIL — DatabaseSync export unavailable' };
    }
    return { name: 'node:sqlite', ok: true, detail: 'OK (built-in)' };
  } catch (e: any) {
    return {
      name: 'node:sqlite',
      ok: false,
      detail: `FAIL — ${e.message}. Requires Node >= 22.5 (Node 22 LTS or Node 24 LTS).`,
    };
  }
}

function dirSizeBytes(dir: string): number {
  let total = 0;
  const stack: string[] = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries: string[];
    try { entries = readdirSync(d); } catch { continue; }
    for (const e of entries) {
      const p = join(d, e);
      try {
        const s = statSync(p);
        if (s.isDirectory()) stack.push(p);
        else total += s.size;
      } catch {}
    }
  }
  return total;
}

function humanSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0, n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// Informational only: Chromium is lazy-downloaded on first PDF export, so being absent is the expected state on a fresh install, not a failure — this must never gate the doctor exit code.
async function checkPuppeteerChromium(): Promise<CheckResult> {
  try {
    const cache = chromiumCachePath();
    if (!existsSync(cache)) {
      return { name: 'puppeteer-chromium', ok: false, informational: true, detail: 'not installed (run `kontexta doctor install-chromium` or wait for first PDF export)' };
    }
    const found = await findInstalledChromium(cache);
    if (!found) {
      return { name: 'puppeteer-chromium', ok: false, informational: true, detail: 'not installed (run `kontexta doctor install-chromium` or wait for first PDF export)' };
    }
    const size = humanSize(dirSizeBytes(cache));
    return { name: 'puppeteer-chromium', ok: true, informational: true, detail: `${found.buildId} (${size}) in ${cache}` };
  } catch (e: any) {
    return { name: 'puppeteer-chromium', ok: false, informational: true, detail: `check failed: ${e?.message ?? e}` };
  }
}

function checkSkillCli(): CheckResult {
  try {
    const entry = resolveToolEntry();
    const onPath = commandExistsOnPath('kontexta');
    return {
      name: 'Skill CLI',
      ok: true,
      detail: `${entry}${onPath ? ' (kontexta on PATH)' : ' (note: kontexta not on PATH; run npm link / global install)'}`,
    };
  } catch (e: any) {
    return { name: 'Skill CLI', ok: false, detail: `FAIL — ${e?.message ?? e}` };
  }
}

function checkSkillSmoke(): CheckResult {
  try {
    const res = runToolCapture(['list', '--json']);
    if (res.status !== 0) {
      return { name: 'Skill smoke test', ok: false, detail: `FAIL (exit ${res.status}): ${res.stderr.trim() || res.stdout.trim()}` };
    }
    const parsed = JSON.parse(res.stdout);
    const count = Array.isArray(parsed) ? parsed.length : 0;
    return {
      name: 'Skill smoke test',
      ok: count > 0,
      detail: count > 0 ? `OK (${count} tools reachable in-process, 0 sockets)` : 'FAIL — tool list empty',
    };
  } catch (e: any) {
    return { name: 'Skill smoke test', ok: false, detail: `FAIL — ${e?.message ?? e}` };
  }
}

function checkSkillInstalls(home: string, cwd: string): CheckResult {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const t of SKILL_TARGETS) {
    for (const [scope, dir] of [
      [`${t.id}:user`, t.userSkillDir(home)],
      [`${t.id}:project`, t.projectSkillDir(cwd)],
    ] as const) {
      const skillFile = join(dir, 'SKILL.md');
      if (existsSync(skillFile) && !seen.has(skillFile)) {
        seen.add(skillFile);
        found.push(`${scope} (${dir})`);
      }
    }
  }
  if (found.length === 0) {
    return {
      name: 'Skill installs',
      ok: true,
      informational: true,
      detail: 'none found — run `kontexta skill install --agent auto --with-rules --with-hooks`',
    };
  }
  return { name: 'Skill installs', ok: true, informational: true, detail: found.join('; ') };
}

function checkSessionHooks(home: string, cwd: string): CheckResult {
  const active: string[] = [];
  for (const t of SKILL_TARGETS) {
    if (!t.supportsSessionHook || !t.hookSettingsPath) continue;
    for (const [scope, isProj] of [
      ['user', false],
      ['project', true],
    ] as const) {
      const p = t.hookSettingsPath(home, cwd, isProj);
      if (hasSessionStartHook(p)) active.push(`${t.id}:${scope} (${p})`);
    }
  }
  return {
    name: 'SessionStart hooks',
    ok: true,
    informational: true,
    detail: active.length > 0 ? active.join('; ') : 'none (optional: pass --with-hooks on `kontexta skill install`)',
  };
}

function checkProjectRules(cwd: string): CheckResult {
  const candidates = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', join('.github', 'copilot-instructions.md')];
  const withRules: string[] = [];
  for (const rel of candidates) {
    const abs = resolve(cwd, rel);
    if (!existsSync(abs)) continue;
    try {
      const text = readFileSync(abs, 'utf8');
      if (/<!--\s*BEGIN\s+kontexta:rules\s+v\d+\.\d+\.\d+\s*-->/.test(text)) {
        withRules.push(rel);
      }
    } catch {}
  }
  return {
    name: 'Project rules',
    ok: true,
    informational: true,
    detail: withRules.length > 0 ? withRules.join(', ') : 'none in cwd (run `kontexta rules --write` in project root)',
  };
}

export async function installChromium(): Promise<number> {
  try {
    const cache = chromiumCachePath();
    mkdirSync(cache, { recursive: true });
    const existing = await findInstalledChromium(cache);
    if (existing) { process.stdout.write(`Already present: ${existing.executablePath}\n`); return 0; }
    const b: any = await import('@puppeteer/browsers');
    const platform = b.detectBrowserPlatform() ?? b.BrowserPlatform.LINUX;
    const buildId = await b.resolveBuildId(b.Browser.CHROMIUM, platform, 'latest');
    const exec = b.computeExecutablePath({ browser: b.Browser.CHROMIUM, buildId, cacheDir: cache });
    process.stdout.write(`Downloading Chromium ${buildId} to ${cache}…\n`);
    await b.install({ browser: b.Browser.CHROMIUM, buildId, cacheDir: cache });
    process.stdout.write(`Installed: ${exec}\n`);
    return 0;
  } catch (e: any) {
    process.stderr.write(`install-chromium failed: ${e?.message ?? e}\n`);
    return 1;
  }
}

export async function runDoctor(argv: string[] = []): Promise<number> {
  const skillMode = argv.includes('--skill');
  const results: CheckResult[] = [
    checkNode(),
    checkDataDir(),
    checkHooks(),
    checkSqlite(),
    await checkPuppeteerChromium(),
  ];
  if (skillMode) {
    const home = process.env.HOME || process.env.USERPROFILE || homedir();
    const cwd = process.cwd();
    results.push(
      checkSkillCli(),
      checkSkillInstalls(home, cwd),
      checkSkillSmoke(),
      checkSessionHooks(home, cwd),
      checkProjectRules(cwd),
    );
  }
  for (const r of results) {
    process.stdout.write(`${r.name}: ${r.detail}\n`);
  }
  return results.every((r) => r.ok || r.informational) ? 0 : 1;
}

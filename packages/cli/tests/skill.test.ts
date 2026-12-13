import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync, readFileSync, writeFileSync, readdirSync, mkdirSync, symlinkSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');

function runSkill(args: string, env: NodeJS.ProcessEnv, cwd = pkgRoot) {
  return execSync(`node ${join(pkgRoot, 'dist', 'index.js')} skill ${args}`, {
    cwd,
    encoding: 'utf8',
    env,
  });
}

describe('kontexta skill install', () => {
  it('installs the skill into HOME/.claude/skills and makes kxta.py executable', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-home-'));
    try {
      const out = runSkill('install', { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome });
      expect(out).toMatch(/Installed kontexta skill/);
      const dest = join(fakeHome, '.claude', 'skills', 'kontexta');
      expect(existsSync(dest)).toBe(true);
      expect(existsSync(join(dest, 'scripts', 'kxta.py'))).toBe(true);
      // Sanity-check the payload is the real skill, not an empty shell.
      const kxta = readFileSync(join(dest, 'scripts', 'kxta.py'), 'utf8');
      expect(kxta).toMatch(/^#!.*python/);
      const skillMd = readFileSync(join(dest, 'SKILL.md'), 'utf8');
      expect(skillMd).toMatch(/No-MCP CLI Mode/);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite an existing install without --force', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-home-'));
    try {
      runSkill('install', { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome });
      let threw = false;
      try {
        execSync('node dist/index.js skill install', {
          cwd: pkgRoot,
          env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
          stdio: 'pipe',
        });
      } catch (e: any) {
        threw = true;
        expect(e.stderr.toString()).toMatch(/already installed/);
      }
      expect(threw).toBe(true);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('--project installs into cwd/.claude/skills', () => {
    const fakeCwd = mkdtempSync(join(tmpdir(), 'kxta-skill-proj-'));
    try {
      execSync('node ' + join(pkgRoot, 'dist/index.js') + ' skill install --project', {
        cwd: fakeCwd,
        encoding: 'utf8',
        env: process.env,
      });
      expect(existsSync(join(fakeCwd, '.claude', 'skills', 'kontexta', 'scripts', 'kxta.py'))).toBe(true);
    } finally {
      rmSync(fakeCwd, { recursive: true, force: true });
    }
  });

  it('rejects unknown flags instead of silently installing user-wide', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-home-'));
    try {
      let threw = false;
      try {
        execSync('node dist/index.js skill install --projet', {
          cwd: pkgRoot,
          env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome },
          stdio: 'pipe',
        });
      } catch (e: any) {
        threw = true;
        expect(e.stderr.toString()).toMatch(/Unknown option: --projet/);
      }
      expect(threw).toBe(true);
      expect(existsSync(join(fakeHome, '.claude'))).toBe(false);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('--force replaces an existing install and leaves no staging dir behind', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-home-'));
    try {
      const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
      runSkill('install', env);
      const marker = join(fakeHome, '.claude', 'skills', 'kontexta', 'stale.txt');
      writeFileSync(marker, 'old');
      const out = runSkill('install --force', env);
      expect(out).toMatch(/new Claude Code session/);
      expect(existsSync(marker)).toBe(false);
      expect(readdirSync(join(fakeHome, '.claude', 'skills'))).toEqual(['kontexta']);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('supports multi-agent installs (--agent cursor,gemini, --agent auto, --agent all --project)', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-multi-home-'));
    const fakeCwd = mkdtempSync(join(tmpdir(), 'kxta-skill-multi-proj-'));
    const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
    try {
      // Pre-create .cursor and .gemini dirs so --agent auto detects them
      mkdirSync(join(fakeHome, '.cursor'), { recursive: true });
      mkdirSync(join(fakeHome, '.gemini'), { recursive: true });

      const autoOut = runSkill('install --agent auto', env);
      expect(autoOut).toMatch(/\(cursor\)/);
      expect(autoOut).toMatch(/\(gemini\)/);
      expect(existsSync(join(fakeHome, '.cursor', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);
      expect(existsSync(join(fakeHome, '.gemini', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);

      const allProjOut = runSkill('install --agent all --project --force', env, fakeCwd);
      expect(allProjOut).toMatch(/\.claude[\\/]skills[\\/]kontexta/);
      expect(allProjOut).toMatch(/\.agents[\\/]skills[\\/]kontexta/);
      expect(allProjOut).toMatch(/\.cursor[\\/]skills[\\/]kontexta/);
      expect(allProjOut).toMatch(/\.gemini[\\/]skills[\\/]kontexta/);
      expect(allProjOut).toMatch(/\.github[\\/]skills[\\/]kontexta/);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeCwd, { recursive: true, force: true });
    }
  });

  it('--with-hooks installs SessionStart idempotently without disturbing user hooks, and uninstall cleans only own entries', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-hook-home-'));
    const claudeDir = join(fakeHome, '.claude');
    const settingsPath = join(claudeDir, 'settings.json');
    const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
    try {
      mkdirSync(claudeDir, { recursive: true });
      writeFileSync(
        settingsPath,
        JSON.stringify(
          {
            theme: 'dark',
            hooks: {
              SessionStart: [{ hooks: [{ type: 'command', command: 'echo user-hook' }] }],
              Stop: [{ hooks: [{ type: 'command', command: 'echo stop-hook' }] }],
            },
          },
          null,
          2,
        ),
      );

      const out1 = runSkill('install --agent claude --with-hooks', env);
      expect(out1).toMatch(/SessionStart hook \(claude\): installed/);

      const after1 = JSON.parse(readFileSync(settingsPath, 'utf8'));
      expect(after1.theme).toBe('dark');
      expect(after1.hooks.Stop).toHaveLength(1);
      expect(after1.hooks.SessionStart).toHaveLength(2);
      expect(after1.hooks.SessionStart[0].hooks[0].command).toBe('echo user-hook');
      expect(after1.hooks.SessionStart[1].hooks[0].command).toContain('--hook-source kontexta-skill');
      expect(after1.hooks.SessionStart[1].hooks[0].command).not.toContain('# kontexta-skill-session-start');
      expect(after1.hooks.SessionStart[1].hooks[0].timeout).toBe(10);

      // Re-run with --force: hook must remain unchanged and not duplicate
      const out2 = runSkill('install --agent claude --with-hooks --force', env);
      expect(out2).toMatch(/SessionStart hook \(claude\): unchanged/);
      const after2 = JSON.parse(readFileSync(settingsPath, 'utf8'));
      expect(after2.hooks.SessionStart).toHaveLength(2);

      // status reflects installed skill + SessionStart hook
      const statusOut = runSkill('status', env);
      expect(statusOut).toMatch(/\[x\] claude/);
      expect(statusOut).toMatch(/SessionStart hook: installed/);

      // uninstall removes skill dir and ONLY kontexta-skill-session-start hook
      const unOut = runSkill('uninstall --agent claude', env);
      expect(unOut).toMatch(/Removed claude skill/);
      expect(unOut).toMatch(/Removed SessionStart hook/);
      expect(existsSync(join(claudeDir, 'skills', 'kontexta'))).toBe(false);

      const afterUn = JSON.parse(readFileSync(settingsPath, 'utf8'));
      expect(afterUn.hooks.SessionStart).toHaveLength(1);
      expect(afterUn.hooks.SessionStart[0].hooks[0].command).toBe('echo user-hook');
      expect(afterUn.hooks.Stop).toHaveLength(1);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('doctor --skill verifies direct CLI smoke test and skill status', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-doc-home-'));
    const fakeData = mkdtempSync(join(tmpdir(), 'kxta-skill-doc-data-'));
    const env = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      KONTEXTA_DATA_DIR: fakeData,
    };
    try {
      runSkill('install --agent claude --with-hooks', env);
      const out = execSync(`node ${join(pkgRoot, 'dist', 'index.js')} doctor --skill`, {
        cwd: fakeHome,
        encoding: 'utf8',
        env,
      });
      expect(out).toMatch(/Skill CLI:/);
      expect(out).toMatch(/Skill smoke test: OK \(\d+ tools reachable in-process/);
      expect(out).toMatch(/Skill installs:.*claude:user/);
      expect(out).toMatch(/SessionStart hooks:.*claude:user/);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeData, { recursive: true, force: true });
    }
  });

  it('omits timeout for gemini hooks, validates JSON pre-copy, preserves symlinks/BOM, and resiliently uninstalls legacy hooks', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-skill-hardening-'));
    const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome };
    try {
      // 1. Gemini SessionStart hook must omit `timeout` (Gemini uses ms, not seconds) and support UTF-8 BOM
      const geminiDir = join(fakeHome, '.gemini');
      const geminiSettings = join(geminiDir, 'settings.json');
      mkdirSync(geminiDir, { recursive: true });
      writeFileSync(geminiSettings, '\uFEFF{"theme":"system"}\n', 'utf8');

      runSkill('install --agent gemini --with-hooks', env);
      const gParsed = JSON.parse(readFileSync(geminiSettings, 'utf8'));
      expect(gParsed.theme).toBe('system');
      expect(gParsed.hooks.SessionStart).toHaveLength(1);
      expect(gParsed.hooks.SessionStart[0].hooks[0].command).toContain('--hook-source kontexta-skill');
      expect('timeout' in gParsed.hooks.SessionStart[0].hooks[0]).toBe(false);

      // 2. Malformed settings.json aborts install BEFORE copying skill files
      const claudeDir = join(fakeHome, '.claude');
      const claudeSettings = join(claudeDir, 'settings.json');
      mkdirSync(claudeDir, { recursive: true });
      writeFileSync(claudeSettings, '{ invalid json', 'utf8');
      let threw = false;
      try {
        execSync(`node ${join(pkgRoot, 'dist', 'index.js')} skill install --agent claude --with-hooks`, {
          cwd: pkgRoot,
          env,
          stdio: 'pipe',
        });
      } catch (e: any) {
        threw = true;
        expect(e.stderr.toString()).toMatch(/Malformed JSON/);
      }
      expect(threw).toBe(true);
      expect(existsSync(join(claudeDir, 'skills', 'kontexta'))).toBe(false);

      // 3. Uninstall with malformed claude settings.json still removes claude skill dir AND cleans gemini legacy/current hook
      writeFileSync(
        geminiSettings,
        JSON.stringify({
          hooks: {
            SessionStart: [{ hooks: [{ type: 'command', command: 'kontexta context --compact # kontexta-skill-session-start' }] }],
          },
        }),
      );
      let unThrew = false;
      try {
        execSync(`node ${join(pkgRoot, 'dist', 'index.js')} skill uninstall --agent claude,gemini`, {
          cwd: pkgRoot,
          env,
          stdio: 'pipe',
        });
      } catch {
        unThrew = true;
      }
      expect(unThrew).toBe(true); // warns/exits 1 due to malformed claude settings
      expect(existsSync(join(geminiDir, 'skills', 'kontexta'))).toBe(false);
      const gAfterUn = JSON.parse(readFileSync(geminiSettings, 'utf8'));
      expect(gAfterUn.hooks).toBeUndefined();

      // 4. Symlinked settings.json is preserved when updating hooks
      if (process.platform !== 'win32') {
        const realTarget = join(fakeHome, 'dotfiles-gemini-settings.json');
        writeFileSync(realTarget, '{"custom":true}\n', 'utf8');
        rmSync(geminiSettings, { force: true });
        symlinkSync(realTarget, geminiSettings);

        runSkill('install --agent gemini --with-hooks --force', env);
        expect(lstatSync(geminiSettings).isSymbolicLink()).toBe(true);
        const targetParsed = JSON.parse(readFileSync(realTarget, 'utf8'));
        expect(targetParsed.custom).toBe(true);
        expect(targetParsed.hooks.SessionStart).toHaveLength(1);
      }
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

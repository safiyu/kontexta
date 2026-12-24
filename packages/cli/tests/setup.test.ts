import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectInstalledAgents } from '../src/setup.js';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const cliBin = join(pkgRoot, 'dist', 'index.js');

describe('kontexta setup', () => {
  it('prints usage with --help and exits 0', () => {
    const out = execFileSync(process.execPath, [cliBin, 'setup', '--help'], {
      cwd: pkgRoot,
      encoding: 'utf8',
    });
    expect(out).toMatch(/kontexta setup/);
    expect(out).toMatch(/--no-mcp/);
    expect(out).toMatch(/--no-start/);
  });

  it('rejects unknown flags cleanly with exit 1', () => {
    const res = spawnSync(process.execPath, [cliBin, 'setup', '--bogus'], {
      cwd: pkgRoot,
      encoding: 'utf8',
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toMatch(/Unknown option: --bogus/);
  });

  it('detectInstalledAgents finds agents from config directories without relying on PATH', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-detect-home-'));
    try {
      mkdirSync(join(fakeHome, '.claude'), { recursive: true });
      mkdirSync(join(fakeHome, '.cursor'), { recursive: true });
      mkdirSync(join(fakeHome, '.gemini'), { recursive: true });
      writeFileSync(join(fakeHome, '.gemini', 'settings.json'), '{}');

      const found = detectInstalledAgents(fakeHome, 'linux', { HOME: fakeHome }, { checkBins: false });
      const ids = found.map((a) => a.id);
      expect(ids).toContain('claude-code');
      expect(ids).toContain('cursor');
      expect(ids).toContain('gemini');
      expect(ids).not.toContain('windsurf');
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('runs --skill --yes --no-start end-to-end and installs skill + SessionStart hooks for detected agents', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-setup-home-'));
    const fakeData = mkdtempSync(join(tmpdir(), 'kxta-setup-data-'));
    const env = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      KONTEXTA_DATA_DIR: fakeData,
    };

    try {
      mkdirSync(join(fakeHome, '.claude'), { recursive: true });
      mkdirSync(join(fakeHome, '.cursor'), { recursive: true });

      const out = execFileSync(process.execPath, [cliBin, 'setup', '--skill', '--yes', '--no-start'], {
        cwd: fakeHome,
        encoding: 'utf8',
        env,
      });

      expect(out).toMatch(/Detected/);
      expect(out).toMatch(/Claude Code/);
      expect(out).toMatch(/Cursor/);
      expect(out).toMatch(/Skill smoke test: OK/);
      expect(existsSync(join(fakeHome, '.claude', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);
      expect(existsSync(join(fakeHome, '.cursor', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);

      const settings = JSON.parse(readFileSync(join(fakeHome, '.claude', 'settings.json'), 'utf8'));
      expect(settings.hooks?.SessionStart?.[0]?.hooks?.[0]?.command).toContain('--hook-source kontexta-skill');
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeData, { recursive: true, force: true });
    }
  });

  it('avoids false positives for ~/.agents and bare ~/.gemini when only Antigravity is present', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-detect-fp-'));
    try {
      mkdirSync(join(fakeHome, '.agents'), { recursive: true });
      mkdirSync(join(fakeHome, '.gemini', 'antigravity'), { recursive: true });

      const found = detectInstalledAgents(fakeHome, 'linux', { HOME: fakeHome }, { checkBins: false });
      const ids = found.map((a) => a.id);
      expect(ids).toContain('antigravity');
      expect(ids).not.toContain('codex');
      expect(ids).not.toContain('gemini');

      // Once Gemini settings.json exists, gemini IS detected
      writeFileSync(join(fakeHome, '.gemini', 'settings.json'), '{}');
      const found2 = detectInstalledAgents(fakeHome, 'linux', { HOME: fakeHome }, { checkBins: false });
      expect(found2.map((a) => a.id)).toContain('gemini');
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('normalizes --agent aliases (claude, gemini-cli) cleanly', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-setup-alias-'));
    const fakeData = mkdtempSync(join(tmpdir(), 'kxta-setup-alias-data-'));
    const env = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      KONTEXTA_DATA_DIR: fakeData,
    };

    try {
      const out = execFileSync(
        process.execPath,
        [cliBin, 'setup', '--agent', 'claude,gemini-cli', '--skill', '--yes', '--no-start'],
        { cwd: fakeHome, encoding: 'utf8', env },
      );
      expect(out).toMatch(/Using specified agents: claude-code, gemini/);
      expect(existsSync(join(fakeHome, '.claude', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);
      expect(existsSync(join(fakeHome, '.gemini', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeData, { recursive: true, force: true });
    }
  });

  it('falls back to Agent Skill ONLY for agents whose native MCP install failed', () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'kxta-setup-partial-'));
    const fakeData = mkdtempSync(join(tmpdir(), 'kxta-setup-partial-data-'));
    const emptyBin = mkdtempSync(join(tmpdir(), 'kxta-empty-path-'));
    const env = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      KONTEXTA_DATA_DIR: fakeData,
      PATH: emptyBin, // guarantees `codex` CLI is missing so codex MCP install fails
    };

    try {
      mkdirSync(join(fakeHome, '.cursor'), { recursive: true });
      mkdirSync(join(fakeHome, '.codex'), { recursive: true });

      const out = execFileSync(
        process.execPath,
        [cliBin, 'setup', '--agent', 'cursor,codex', '--mode', 'mcp', '--yes', '--no-start'],
        { cwd: fakeHome, encoding: 'utf8', env },
      );

      expect(out).toMatch(/✓ cursor:/);
      expect(out).toMatch(/✗ codex:/);
      expect(out).toMatch(/Falling back to zero-daemon Agent Skill for failed MCP target\(s\): codex/);

      // Cursor succeeded via MCP -> must NOT get Skill fallback installed
      expect(existsSync(join(fakeHome, '.cursor', 'mcp.json'))).toBe(true);
      expect(existsSync(join(fakeHome, '.cursor', 'skills', 'kontexta', 'SKILL.md'))).toBe(false);

      // Codex failed MCP -> must get Skill fallback installed under ~/.agents/skills
      expect(existsSync(join(fakeHome, '.agents', 'skills', 'kontexta', 'SKILL.md'))).toBe(true);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeData, { recursive: true, force: true });
      rmSync(emptyBin, { recursive: true, force: true });
    }
  });
});

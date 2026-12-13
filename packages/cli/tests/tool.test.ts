import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const cliBin = join(pkgRoot, 'dist', 'index.js');

describe('kontexta direct no-MCP CLI commands', () => {
  it('runs list --json, context --compact, rules --write, and bundle against an isolated data dir', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kxta-cli-tool-'));
    const dataDir = join(dir, 'data');
    const projDir = join(dir, 'proj');
    const env = {
      ...process.env,
      HOME: dir,
      USERPROFILE: dir,
      KONTEXTA_DATA_DIR: dataDir,
    };

    try {
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(projDir, { recursive: true });

      const listOut = execFileSync(process.execPath, [cliBin, 'list', '--json'], { cwd: projDir, encoding: 'utf8', env });
      const tools = JSON.parse(listOut);
      expect(Array.isArray(tools)).toBe(true);
      expect(tools.some((t: any) => t.name === 'files_search')).toBe(true);

      const ctxOut = execFileSync(process.execPath, [cliBin, 'context', '--compact'], { cwd: projDir, encoding: 'utf8', env });
      expect(ctxOut).toMatch(/Kontexta welcome/);

      const rulesOut = execFileSync(process.execPath, [cliBin, 'rules', '--write', 'AGENTS.md'], { cwd: projDir, encoding: 'utf8', env });
      expect(rulesOut).toMatch(/AGENTS\.md: created/);
      expect(existsSync(join(projDir, 'AGENTS.md'))).toBe(true);

      const bundleOut = execFileSync(process.execPath, [cliBin, 'bundle', '--out', '.kontexta/briefing.md'], { cwd: projDir, encoding: 'utf8', env });
      expect(bundleOut).toMatch(/Wrote \.kontexta[\\/]briefing\.md/);
      const briefing = readFileSync(join(projDir, '.kontexta', 'briefing.md'), 'utf8');
      expect(briefing).toMatch(/# Kontexta Offline Context Briefing/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

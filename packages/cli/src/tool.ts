import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveMcpEntry } from './mcp.js';

export function resolveToolEntry(): string {
  const entry = join(dirname(resolveMcpEntry()), 'tool-cli.js');
  if (!existsSync(entry)) {
    throw new Error(`tool-cli.js not found next to the MCP entry (${entry}). Rebuild apps/mcp.`);
  }
  return entry;
}

export async function runTool(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const r = spawnSync(process.execPath, [resolveToolEntry(), ...argv], {
    stdio: 'inherit',
    env: { ...env, KONTEXTA_CLI_MODE: '1' },
  });
  return r.status ?? 1;
}

export function runToolCapture(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [resolveToolEntry(), ...argv], {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    env: { ...env, KONTEXTA_CLI_MODE: '1' },
  });
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
  };
}

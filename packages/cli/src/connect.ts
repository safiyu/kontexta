import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveMcpEntry } from './mcp.js';

export function resolveConnectEntry(): string {
  const entry = join(dirname(resolveMcpEntry()), 'connect-cli.js');
  if (!existsSync(entry)) throw new Error(`connect-cli.js not found next to the MCP entry (${entry}). Rebuild apps/mcp.`);
  return entry;
}

// The `kontexta` wrapper is what makes `npx -y kontexta mcp` valid, so tell the installer it exists.
export async function runConnect(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const r = spawnSync(process.execPath, [resolveConnectEntry(), ...argv], { stdio: 'inherit', env: { KONTEXTA_INSTALL_HINT: 'npm', ...env, KONTEXTA_VIA_CLI: '1' } });
  return r.status ?? 1;
}

export function runConnectCapture(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(process.execPath, [resolveConnectEntry(), ...argv], {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    env: { KONTEXTA_INSTALL_HINT: 'npm', ...env, KONTEXTA_VIA_CLI: '1' },
  });
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
  };
}

import { createRequire } from 'node:module';
import { spawn, ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import open from 'open';
import { resolveDataDir } from './util/data-dir.js';
import { pickPort } from './util/port.js';

function resolveServerEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const bundled = resolve(here, '..', 'bundle', 'standalone', 'apps', 'web', 'server.js');
  if (existsSync(bundled)) return bundled;
  const dev = resolve(here, '..', '..', '..', 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js');
  if (existsSync(dev)) return dev;
  throw new Error(
    'Web bundle not found. In dev, run `pnpm build` at the repo root. If installed via npm, the bundle should be under packages/cli/bundle/standalone/.',
  );
}

async function waitHealth(port: number, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.status === 200) return;
    } catch { /* not up yet */ }
    await delay(500);
  }
  throw new Error(`Health check timed out after ${timeoutMs}ms`);
}

export async function runStart(opts?: { openPath?: string; noOpen?: boolean; skipReconcile?: boolean }): Promise<never> {
  const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
  if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 5)) {
    process.stderr.write(
      `kontexta requires Node >= 22.5 (Node 22 LTS or Node 24 LTS; found v${process.versions.node}).\n`,
    );
    process.exit(1);
  }

  try {
    const req = createRequire(import.meta.url);
    const { DatabaseSync } = req('node:sqlite');
    if (typeof DatabaseSync !== 'function') {
      throw new Error('DatabaseSync missing from node:sqlite');
    }
  } catch (e: any) {
    process.stderr.write(
      `kontexta requires Node >= 22.5 with built-in node:sqlite (found v${process.versions.node}): ${e?.message ?? e}\n`,
    );
    process.exit(1);
  }

  const data = resolveDataDir();
  process.stdout.write(`Using data at ${data.path}\n`);

  if (!opts?.skipReconcile && !process.env.KONTEXTA_NO_HOOKS) {
    try {
      const { runHooks } = await import('./hooks.js');
      await runHooks(['reconcile'], { ...process.env, KONTEXTA_DATA_DIR: data.path });
    } catch (e: any) {
      process.stderr.write(`hooks reconcile skipped: ${e?.message ?? e}\n`);
    }
    try {
      const { runConnect } = await import('./connect.js');
      await runConnect(['reconcile'], { ...process.env, KONTEXTA_DATA_DIR: data.path });
    } catch (e: any) {
      process.stderr.write(`MCP reconcile skipped: ${e?.message ?? e}\n`);
    }
  }

  const rawPort = process.env.PORT;
  const preferred = rawPort && /^\d+$/.test(rawPort) ? Number(rawPort) : 23002;
  if (rawPort && !/^\d+$/.test(rawPort)) {
    process.stderr.write(`PORT=${rawPort} is not a valid integer; using 23002\n`);
  }
  const port = await pickPort(preferred);
  if (port !== preferred) {
    process.stdout.write(`Port ${preferred} busy — using ${port}\n`);
  }

  const server = resolveServerEntry();
  const child: ChildProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', server], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ...process.env,
      PORT: String(port),
      KONTEXTA_DATA_DIR: data.path,
      HOSTNAME: '127.0.0.1',
      // Tell the dashboard how it was installed. Without this, detectInstall()
      // falls through to "source" (no docker marker, no npm_execpath on a
      // direct node spawn) and the config snippets point at the bundled
      // node_modules copy of kontexta-mcp instead of the npx command.
      KONTEXTA_INSTALL_HINT: 'npm',
    },
  });

  // Track actual process exit — `child.killed` flips true as soon as a signal
  // is *sent*, so gating a SIGKILL escalation on it means the kill never fires.
  let exited = false;
  const forward = (sig: NodeJS.Signals) => {
    child.kill(sig);
    setTimeout(() => { if (!exited) child.kill('SIGKILL'); }, 5000).unref();
  };
  process.on('SIGTERM', () => forward('SIGTERM'));
  process.on('SIGINT', () => forward('SIGTERM'));
  child.on('exit', (code) => { exited = true; process.exit(code ?? 0); });

  // Client registry (Phase 2 identity): this launcher is a thin spawner with
  // no kxta-core dependency — core is shipped separately in the bundle and
  // must not be imported here, or tsup would fold all of core (better-sqlite3,
  // onnxruntime, …) into dist/index.js and break `npm publish`. So this
  // process does NOT open the DB. The spawned web server does: waitHealth()
  // below polls /api/health, whose handler calls ensureDbInitialized(), which
  // runs recordClientConnected(os.hostname()). The `start` path is therefore
  // registered transitively via the health probe.
  try {
    await waitHealth(port);
  } catch (e: any) {
    process.stderr.write(`${e.message}\n`);
    child.kill('SIGKILL');
    process.exit(1);
  }

  // Match the address we bind (HOSTNAME=127.0.0.1) — printing/opening
  // localhost is confusing when localhost resolves to ::1 first on IPv6 hosts.
  const baseUrl = `http://127.0.0.1:${port}`;
  const openUrl = `${baseUrl}${opts?.openPath ?? ''}`;
  process.stdout.write(`Kontexta is ready at ${baseUrl}\n`);
  if (!opts?.noOpen && !process.env.KONTEXTA_NO_OPEN) {
    try { await open(openUrl); } catch { /* headless env — URL already printed */ }
  }

  return new Promise<never>(() => {});
}

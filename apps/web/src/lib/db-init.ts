import { getDataDir, ensureDataDir, getDatabase, resetDataDirCache, syncAgentRows, stageEmitter, syncProjectsSidecar, pruneHookState, recordClientConnected } from "kxta-core";
import os from "node:os";

export let DATA_DIR = getDataDir();

const CLIENT_HEARTBEAT_TTL_MS = 60_000;
let initializedDataDir: string | null = null;
let lastEnvDataDir: string | undefined = undefined;
let lastClientHeartbeatAt = 0;
let lastClientHeartbeatDir: string | null = null;

export function ensureDbInitialized() {
  const isTestEnv = Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
  const currentEnvDataDir = process.env.KONTEXTA_DATA_DIR;

  // In test suites, multiple tests share a worker process and mutate
  // KONTEXTA_DATA_DIR across tests; in production, resolve and ensure the
  // directory only once (or if KONTEXTA_DATA_DIR changes).
  if (
    isTestEnv ||
    initializedDataDir === null ||
    currentEnvDataDir !== lastEnvDataDir
  ) {
    resetDataDirCache();
    DATA_DIR = getDataDir();
    ensureDataDir();
    initializedDataDir = DATA_DIR;
    lastEnvDataDir = currentEnvDataDir;
  }

  if (!globalThis.__kontextaDb) {
    getDatabase(); // Auto-initializes using core's unified path resolution
  }

  // Register/heartbeat this machine in clients at most once per minute in
  // steady state so read-only GET requests do not perform a SQLite write each time.
  const now = Date.now();
  if (
    isTestEnv ||
    lastClientHeartbeatDir !== DATA_DIR ||
    now - lastClientHeartbeatAt >= CLIENT_HEARTBEAT_TTL_MS
  ) {
    try {
      recordClientConnected(os.hostname());
      lastClientHeartbeatAt = now;
      lastClientHeartbeatDir = DATA_DIR;
    } catch (e) {
      console.warn("[identity] recordClientConnected failed:", e);
    }
  }

  ensureHooksStaged();
}

let hooksStagedFor: string | null = null;

// Runs once per data dir per process; failures are logged, never fatal: the dashboard must come up even if hooks staging can't write.
export function ensureHooksStaged(): void {
  if (hooksStagedFor === DATA_DIR) return;
  hooksStagedFor = DATA_DIR;
  try {
    syncAgentRows();
    stageEmitter(DATA_DIR);
    syncProjectsSidecar(DATA_DIR);
    pruneHookState(DATA_DIR);
  } catch (e) {
    console.warn("[hooks] staging failed:", e);
  }
}

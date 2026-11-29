import { getDataDir, ensureDataDir, getDatabase, resetDataDirCache, syncAgentRows, stageEmitter, syncProjectsSidecar, pruneHookState, recordClientConnected } from "kxta-core";
import os from "node:os";

export let DATA_DIR = getDataDir();

const CLIENT_HEARTBEAT_TTL_MS = 60_000;

interface DbInitState {
  initializedDataDir: string | null;
  lastEnvDataDir: string | undefined;
  lastClientHeartbeatAt: number;
  lastClientHeartbeatDir: string | null;
  hooksStagedFor: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __kontextaDbInitState: DbInitState | undefined;
}

function getInitState(): DbInitState {
  if (!globalThis.__kontextaDbInitState) {
    globalThis.__kontextaDbInitState = {
      initializedDataDir: null,
      lastEnvDataDir: undefined,
      lastClientHeartbeatAt: 0,
      lastClientHeartbeatDir: null,
      hooksStagedFor: null,
    };
  }
  return globalThis.__kontextaDbInitState;
}

export function ensureDbInitialized() {
  const isTestEnv = Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
  const currentEnvDataDir = process.env.KONTEXTA_DATA_DIR;
  const state = getInitState();

  // In test suites, multiple tests share a worker process and mutate
  // KONTEXTA_DATA_DIR across tests; in runtime, share initialized state
  // across dev route bundles on globalThis.
  if (
    isTestEnv ||
    state.initializedDataDir === null ||
    currentEnvDataDir !== state.lastEnvDataDir
  ) {
    resetDataDirCache();
    DATA_DIR = getDataDir();
    ensureDataDir();
    state.initializedDataDir = DATA_DIR;
    state.lastEnvDataDir = currentEnvDataDir;
  } else {
    DATA_DIR = state.initializedDataDir;
  }

  if (!globalThis.__kontextaDb) {
    getDatabase(); // Auto-initializes using core's unified path resolution
  }

  // Register/heartbeat this machine in clients at most once per minute in
  // steady state so read-only GET requests do not perform a SQLite write each time.
  const now = Date.now();
  if (
    isTestEnv ||
    state.lastClientHeartbeatDir !== DATA_DIR ||
    now - state.lastClientHeartbeatAt >= CLIENT_HEARTBEAT_TTL_MS
  ) {
    try {
      recordClientConnected(os.hostname());
      state.lastClientHeartbeatAt = now;
      state.lastClientHeartbeatDir = DATA_DIR;
    } catch (e) {
      console.warn("[identity] recordClientConnected failed:", e);
    }
  }

  ensureHooksStaged();
}

// Runs once per data dir per process; failures are logged, never fatal: the dashboard must come up even if hooks staging can't write.
export function ensureHooksStaged(): void {
  const isTestEnv = Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
  const state = getInitState();
  if (!isTestEnv && state.hooksStagedFor === DATA_DIR) return;
  state.hooksStagedFor = DATA_DIR;
  try {
    syncAgentRows();
    stageEmitter(DATA_DIR);
    syncProjectsSidecar(DATA_DIR);
    pruneHookState(DATA_DIR);
  } catch (e) {
    console.warn("[hooks] staging failed:", e);
  }
}

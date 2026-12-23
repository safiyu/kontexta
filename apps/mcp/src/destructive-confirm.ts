import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { getDataDir } from "kxta-core";

export const DESTRUCTIVE_TOOLS: ReadonlySet<string> = new Set([
  "files_delete",
  "folders_delete",
  "files_restore",
  "resources_delete_report",
  "calendar_entities_delete",
  "calendar_events_delete",
]);

export function isDestructiveTool(name: string): boolean {
  return DESTRUCTIVE_TOOLS.has(name);
}

interface PersistedDestructiveEntry {
  token: string;
  toolName: string;
  args: Record<string, unknown>;
  expiresAt: number;
}

function isSymlinkPath(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch (e: any) {
    if (e?.code === "ENOENT") return false;
    return true;
  }
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const ia = new Int32Array(sab);
  Atomics.wait(ia, 0, 0, ms);
}

export class DestructiveConfirmStore {
  private readonly ttlMs: number;
  private readonly persistPath: string;

  constructor(opts: { ttlMs?: number; persistPath?: string } = {}) {
    this.ttlMs = opts.ttlMs ?? 60_000;
    this.persistPath = opts.persistPath ?? join(getDataDir(), "destructive-pending.json");
  }

  private withPersistLock<T>(fn: () => T): T | undefined {
    if (isSymlinkPath(this.persistPath)) return undefined;
    const dir = dirname(this.persistPath);
    const lockPath = `${this.persistPath}.lock`;
    mkdirSync(dir, { recursive: true });

    let lockFd: number | null = null;
    const deadline = Date.now() + 1000;
    while (lockFd === null) {
      try {
        lockFd = openSync(lockPath, "wx", 0o600);
      } catch (e: any) {
        if (e?.code !== "EEXIST") return undefined;
        try {
          const st = lstatSync(lockPath);
          if (st.isSymbolicLink() || Date.now() - st.mtimeMs > 10_000) {
            unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Lock vanished; retry until deadline.
        }
        if (Date.now() >= deadline) return undefined;
        sleepSync(15);
      }
    }

    try {
      return fn();
    } finally {
      try { closeSync(lockFd); } catch {}
      try { unlinkSync(lockPath); } catch {}
    }
  }

  private readPersisted(): PersistedDestructiveEntry[] {
    if (isSymlinkPath(this.persistPath) || !existsSync(this.persistPath)) return [];
    try {
      const raw = readFileSync(this.persistPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const now = Date.now();
      return parsed.filter(
        (e): e is PersistedDestructiveEntry =>
          Boolean(
            e &&
              typeof e.token === "string" &&
              typeof e.toolName === "string" &&
              e.args !== null &&
              typeof e.args === "object" &&
              !Array.isArray(e.args) &&
              typeof e.expiresAt === "number" &&
              e.expiresAt >= now,
          ),
      );
    } catch {
      return [];
    }
  }

  private writePersisted(entries: PersistedDestructiveEntry[]): void {
    if (isSymlinkPath(this.persistPath)) return;
    const dir = dirname(this.persistPath);
    const tmp = `${this.persistPath}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
    try {
      if (entries.length === 0) {
        if (existsSync(this.persistPath)) unlinkSync(this.persistPath);
        return;
      }
      mkdirSync(dir, { recursive: true });
      writeFileSync(tmp, JSON.stringify(entries), { encoding: "utf8", mode: 0o600 });
      try { chmodSync(tmp, 0o600); } catch { /* ignore on Windows / restricted FS */ }
      renameSync(tmp, this.persistPath);
    } catch {
      try { if (existsSync(tmp)) unlinkSync(tmp); } catch {}
    }
  }

  stash(toolName: string, args: Record<string, unknown>): { token: string; expiresAt: number } {
    const token = randomBytes(32).toString("hex");
    const expiresAt = Date.now() + this.ttlMs;
    const stashed = this.withPersistLock(() => {
      const persisted = this.readPersisted().filter((e) => e.token !== token);
      persisted.push({ token, toolName, args, expiresAt });
      this.writePersisted(persisted);
      return true;
    });
    if (!stashed) {
      throw new Error("Could not persist confirmation token (lock busy or symlink detected)");
    }
    return { token, expiresAt };
  }

  consume(
    token: string,
    expectedToolName: string,
  ): { toolName: string; args: Record<string, unknown> } | null {
    const found = this.withPersistLock(() => {
      const all = this.readPersisted();
      const match = all.find((e) => e.token === token);
      if (!match) {
        this.writePersisted(all);
        return null;
      }
      if (match.toolName !== expectedToolName) {
        this.writePersisted(all);
        return null;
      }
      this.writePersisted(all.filter((e) => e.token !== token));
      return match;
    });

    if (!found || found.expiresAt < Date.now()) return null;
    return { toolName: found.toolName, args: found.args };
  }
}

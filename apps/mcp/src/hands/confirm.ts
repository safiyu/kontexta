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
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { runProcess } from "./executor.js";
import type { ExecResult } from "./types.js";

interface PendingEntry {
  toolName: string;
  projectName: string;
  resolvedArgv: string[];
  workingDir: string;
  env: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number;
  expiresAt: number;
  execute: () => Promise<ExecResult>;
}

interface PersistedPendingEntry {
  token: string;
  toolName: string;
  projectName: string;
  resolvedArgv: string[];
  workingDir: string;
  env: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number;
  expiresAt: number;
}

export interface StashInput {
  toolName: string;
  projectName: string;
  resolvedArgv: string[];
  workingDir: string;
  env: Record<string, string>;
  timeoutMs?: number;
  maxOutputBytes?: number;
  execute: () => Promise<ExecResult>;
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

export class ConfirmStore {
  private map = new Map<string, PendingEntry>();
  private ttlMs: number;
  private persistPath?: string;

  constructor(opts: { ttlMs?: number; persistPath?: string } = {}) {
    this.ttlMs = opts.ttlMs ?? 60_000;
    this.persistPath = opts.persistPath;
  }

  private sweepExpired(): void {
    const now = Date.now();
    for (const [token, entry] of this.map) {
      if (entry.expiresAt < now) this.map.delete(token);
    }
  }

  private withPersistLock<T>(fn: () => T): T | undefined {
    if (!this.persistPath) return undefined;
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
          const st = statSync(lockPath);
          if (Date.now() - st.mtimeMs > 10_000) {
            unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Lock vanished or inaccessible; retry until deadline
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

  private readPersisted(): PersistedPendingEntry[] {
    if (!this.persistPath || isSymlinkPath(this.persistPath) || !existsSync(this.persistPath)) return [];
    try {
      const raw = readFileSync(this.persistPath, "utf8");
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const now = Date.now();
      return parsed.filter(
        (e): e is PersistedPendingEntry =>
          Boolean(e && typeof e.token === "string" && typeof e.expiresAt === "number" && e.expiresAt >= now)
      );
    } catch {
      return [];
    }
  }

  private writePersisted(entries: PersistedPendingEntry[]): void {
    if (!this.persistPath || isSymlinkPath(this.persistPath)) return;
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

  stash(input: StashInput): string {
    this.sweepExpired();
    const token = randomBytes(32).toString("hex");
    const expiresAt = Date.now() + this.ttlMs;
    this.map.set(token, { ...input, expiresAt });

    if (this.persistPath) {
      this.withPersistLock(() => {
        const persisted = this.readPersisted().filter((e) => e.token !== token);
        persisted.push({
          token,
          toolName: input.toolName,
          projectName: input.projectName,
          resolvedArgv: input.resolvedArgv,
          workingDir: input.workingDir,
          env: input.env,
          timeoutMs: input.timeoutMs,
          maxOutputBytes: input.maxOutputBytes,
          expiresAt,
        });
        this.writePersisted(persisted);
      });
    }

    return token;
  }

  consume(token: string): { execute: () => Promise<ExecResult>; toolName: string } | null {
    const entry = this.map.get(token);
    if (entry) {
      this.map.delete(token);
      if (this.persistPath) {
        this.withPersistLock(() => {
          this.writePersisted(this.readPersisted().filter((e) => e.token !== token));
        });
      }
      if (entry.expiresAt < Date.now()) return null;
      return { execute: entry.execute, toolName: entry.toolName };
    }

    if (!this.persistPath) return null;

    const found = this.withPersistLock(() => {
      const all = this.readPersisted();
      const match = all.find((e) => e.token === token);
      if (!match) {
        this.writePersisted(all);
        return null;
      }
      this.writePersisted(all.filter((e) => e.token !== token));
      return match;
    });

    if (!found || found.expiresAt < Date.now()) return null;
    return {
      toolName: found.toolName,
      execute: () =>
        runProcess(
          found.resolvedArgv,
          found.workingDir,
          found.env,
          found.timeoutMs ?? 60_000,
          found.maxOutputBytes ?? 100_000,
        ),
    };
  }

  clearProject(projectName: string): void {
    for (const [token, entry] of this.map) {
      if (entry.projectName === projectName) this.map.delete(token);
    }
    if (this.persistPath) {
      this.withPersistLock(() => {
        this.writePersisted(this.readPersisted().filter((e) => e.projectName !== projectName));
      });
    }
  }

  clearAll(): void {
    this.map.clear();
    if (this.persistPath) {
      this.withPersistLock(() => {
        this.writePersisted([]);
      });
    }
  }
}

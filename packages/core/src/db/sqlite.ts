import { existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface NodeSqliteModule {
  DatabaseSync: new (
    path: string,
    options?: {
      open?: boolean;
      readOnly?: boolean;
      allowExtension?: boolean;
      enableForeignKeyConstraints?: boolean;
      timeout?: number;
    },
  ) => RawDatabaseSync;
}

interface RawStatementSync {
  run(...params: any[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: any[]): any;
  all(...params: any[]): any[];
  iterate(...params: any[]): IterableIterator<any>;
  setAllowUnknownNamedParameters?(enabled: boolean): void;
  setReadBigInts?(enabled: boolean): void;
}

interface RawDatabaseSync {
  prepare(sql: string): RawStatementSync;
  exec(sql: string): void;
  close(): void;
  readonly isOpen?: boolean;
  readonly isTransaction?: boolean;
}

let cachedNodeSqlite: NodeSqliteModule | null = null;
const SQLITE_WARN_FLAG = "__kontextaSqliteWarnFiltered";

function suppressSqliteExperimentalWarning(): void {
  const g = globalThis as Record<string, unknown>;
  if (g[SQLITE_WARN_FLAG]) return;
  g[SQLITE_WARN_FLAG] = true;
  const origEmitWarning = process.emitWarning.bind(process) as (...args: any[]) => void;
  (process as any).emitWarning = (warning: any, ...args: any[]) => {
    const msg = typeof warning === "string" ? warning : warning?.message ?? "";
    const type =
      typeof args[0] === "string"
        ? args[0]
        : typeof args[0] === "object" && args[0] !== null
          ? args[0].type
          : warning?.name;
    if (type === "ExperimentalWarning" && /SQLite is an experimental feature/i.test(String(msg))) {
      return;
    }
    return origEmitWarning(warning, ...args);
  };
}

function loadNodeSqlite(): NodeSqliteModule {
  if (cachedNodeSqlite) return cachedNodeSqlite;
  suppressSqliteExperimentalWarning();
  try {
    cachedNodeSqlite = require("node:sqlite") as NodeSqliteModule;
    return cachedNodeSqlite;
  } catch (err: any) {
    throw new Error(
      `Kontexta requires Node >= 22.5 (with built-in node:sqlite); found v${process.versions.node}. ${err?.message ?? err}`,
    );
  }
}

const ERRNO_TO_SQLITE_CODE: Record<number, string> = {
  5: "SQLITE_BUSY",
  6: "SQLITE_LOCKED",
  11: "SQLITE_CORRUPT",
  19: "SQLITE_CONSTRAINT",
  26: "SQLITE_NOTADB",
  275: "SQLITE_CONSTRAINT_CHECK",
  517: "SQLITE_BUSY_SNAPSHOT",
  787: "SQLITE_CONSTRAINT_FOREIGNKEY",
  1031: "SQLITE_READONLY_CANTLOCK",
  1299: "SQLITE_CONSTRAINT_NOTNULL",
  1555: "SQLITE_CONSTRAINT_PRIMARYKEY",
  2067: "SQLITE_CONSTRAINT_UNIQUE",
};

function remapSqliteError(err: unknown): never {
  if (err && typeof err === "object") {
    const e = err as Record<string, any>;
    if (e.code === "ERR_SQLITE_ERROR" && typeof e.errcode === "number") {
      const mapped = ERRNO_TO_SQLITE_CODE[e.errcode];
      if (mapped) {
        e.code = mapped;
      }
    }
  }
  throw err;
}

function normalizeValue(val: unknown): unknown {
  if (val instanceof Uint8Array && !Buffer.isBuffer(val)) {
    return Buffer.from(val.buffer, val.byteOffset, val.byteLength);
  }
  return val;
}

function normalizeRow<T = any>(row: T): T {
  if (row && typeof row === "object") {
    const rec = row as Record<string, unknown>;
    if (Object.getPrototypeOf(row) === null) {
      // Allocate a standard plain object rather than mutating prototype via Object.setPrototypeOf
      // so V8 keeps fast hidden-class property access across result rows.
      const out: Record<string, unknown> = {};
      const keys = Object.keys(rec);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        out[k] = normalizeValue(rec[k]);
      }
      return out as unknown as T;
    }
    const keys = Object.keys(rec);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      rec[k] = normalizeValue(rec[k]);
    }
  }
  return row;
}

function normalizeArgs(args: any[]): any[] {
  if (args.length === 1 && Array.isArray(args[0])) {
    return args[0];
  }
  return args;
}

export interface SqliteOpenOptions {
  timeout?: number;
  readonly?: boolean;
  readOnly?: boolean;
  fileMustExist?: boolean;
}

export interface SqliteRunResult {
  changes: number | bigint;
  lastInsertRowid: number | bigint;
}

export interface SqlitePragmaOptions {
  simple?: boolean;
}

export class SqliteStatement<BindParameters extends unknown[] | Record<string, unknown> = any[], Result = any> {
  private readonly raw: RawStatementSync;

  constructor(raw: RawStatementSync) {
    this.raw = raw;
    try {
      this.raw.setAllowUnknownNamedParameters?.(true);
    } catch {
      // Older minor versions or non-named statements can ignore cleanly
    }
  }

  run(...params: any[]): SqliteRunResult {
    try {
      return this.raw.run(...normalizeArgs(params));
    } catch (err) {
      remapSqliteError(err);
    }
  }

  get(...params: any[]): Result | undefined {
    try {
      const row = this.raw.get(...normalizeArgs(params));
      return row === undefined ? undefined : normalizeRow(row);
    } catch (err) {
      remapSqliteError(err);
    }
  }

  all(...params: any[]): Result[] {
    try {
      const rows = this.raw.all(...normalizeArgs(params));
    for (let i = 0; i < rows.length; i++) {
      rows[i] = normalizeRow(rows[i]);
    }
    return rows;
    } catch (err) {
      remapSqliteError(err);
    }
  }

  *iterate(...params: any[]): IterableIterator<Result> {
    let iter: IterableIterator<Result>;
    try {
      iter = this.raw.iterate(...normalizeArgs(params));
    } catch (err) {
      remapSqliteError(err);
    }
    for (const row of iter) {
      yield normalizeRow(row);
    }
  }
}

export interface SqliteTransaction<F extends (...args: any[]) => any> {
  (...args: Parameters<F>): ReturnType<F>;
  default: (...args: Parameters<F>) => ReturnType<F>;
  deferred: (...args: Parameters<F>) => ReturnType<F>;
  immediate: (...args: Parameters<F>) => ReturnType<F>;
  exclusive: (...args: Parameters<F>) => ReturnType<F>;
}

/**
 * `better-sqlite3`-compatible wrapper backed by Node's built-in `node:sqlite`
 * (`DatabaseSync`), requiring zero native C++ compilation or external binaries.
 */
const STMT_CACHE_MAX = 256;
const SCHEMA_CHANGE_RE = /^\s*(?:ALTER|CREATE|DROP|ATTACH|DETACH|VACUUM|REINDEX|PRAGMA)\b/i;

export class SqliteDatabase {
  private readonly raw: RawDatabaseSync;
  readonly name: string;
  private _closed = false;
  private _txnDepth = 0;
  private _spCounter = 0;
  private readonly _stmtCache = new Map<string, SqliteStatement<any, any>>();

  constructor(filename: string, options: SqliteOpenOptions = {}) {
    const { DatabaseSync } = loadNodeSqlite();
    const readOnly = Boolean(options.readonly ?? options.readOnly);
    this.name = filename;
    if (
      options.fileMustExist &&
      filename !== "" &&
      filename !== ":memory:" &&
      !filename.startsWith("file:") &&
      !existsSync(filename)
    ) {
      const err: any = new Error(`unable to open database file: ${filename}`);
      err.code = "SQLITE_CANTOPEN";
      throw err;
    }
    try {
      this.raw = new DatabaseSync(filename, { readOnly });
      if (typeof options.timeout === "number" && Number.isFinite(options.timeout) && options.timeout > 0) {
        this.raw.exec(`PRAGMA busy_timeout = ${Math.floor(options.timeout)}`);
      }
    } catch (err) {
      remapSqliteError(err);
    }
  }

  get open(): boolean {
    return !this._closed && Boolean(this.raw.isOpen);
  }

  get inTransaction(): boolean {
    return this._txnDepth > 0 || Boolean(this.raw.isTransaction);
  }

  prepare<BindParameters extends unknown[] | Record<string, unknown> = any[], Result = any>(
    sql: string,
  ): SqliteStatement<BindParameters, Result> {
    try {
      const skipCache = SCHEMA_CHANGE_RE.test(sql);
      if (skipCache) {
        if (/^\s*(?:ALTER|CREATE|DROP|ATTACH|DETACH|VACUUM|REINDEX)\b/i.test(sql)) {
          this._stmtCache.clear();
        }
        return new SqliteStatement<BindParameters, Result>(this.raw.prepare(sql));
      }
      const cached = this._stmtCache.get(sql);
      if (cached) {
        this._stmtCache.delete(sql);
        this._stmtCache.set(sql, cached);
        return cached as SqliteStatement<BindParameters, Result>;
      }
      const stmt = new SqliteStatement<BindParameters, Result>(this.raw.prepare(sql));
      if (this._stmtCache.size >= STMT_CACHE_MAX) {
        const oldest = this._stmtCache.keys().next().value;
        if (oldest !== undefined) this._stmtCache.delete(oldest);
      }
      this._stmtCache.set(sql, stmt);
      return stmt;
    } catch (err) {
      remapSqliteError(err);
    }
  }

  exec(sql: string): this {
    try {
      this._stmtCache.clear();
      this.raw.exec(sql);
      return this;
    } catch (err) {
      remapSqliteError(err);
    }
  }

  pragma(source: string, options?: SqlitePragmaOptions): any {
    const clean = source.trim().replace(/^PRAGMA\s+/i, "");
    const rows = this.prepare(`PRAGMA ${clean}`).all();
    if (options?.simple) {
      if (rows.length === 0) return undefined;
      const first = rows[0] as Record<string, unknown>;
      const keys = Object.keys(first);
      return keys.length > 0 ? first[keys[0]] : undefined;
    }
    return rows;
  }

  transaction<F extends (...args: any[]) => any>(fn: F): SqliteTransaction<F> {
    const runWithMode = (mode: "DEFERRED" | "IMMEDIATE" | "EXCLUSIVE" | null, args: Parameters<F>): ReturnType<F> => {
      const isOuter = this._txnDepth === 0;
      const spName = isOuter ? null : `kxta_sp_${++this._spCounter}`;
      try {
        if (isOuter) {
          this.raw.exec(mode ? `BEGIN ${mode}` : "BEGIN");
        } else {
          this.raw.exec(`SAVEPOINT ${spName}`);
        }
      } catch (err) {
        remapSqliteError(err);
      }

      this._txnDepth++;
      try {
        const result = fn(...args);
        try {
          if (isOuter) {
            this.raw.exec("COMMIT");
          } else {
            this.raw.exec(`RELEASE SAVEPOINT ${spName}`);
          }
        } catch (commitErr) {
          remapSqliteError(commitErr);
        }
        return result;
      } catch (err) {
        try {
          if (isOuter) {
            this.raw.exec("ROLLBACK");
          } else {
            this.raw.exec(`ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName}`);
          }
        } catch {
          // Ignore rollback failure so the original error propagates cleanly
        }
        throw err;
      } finally {
        this._txnDepth--;
      }
    };

    const wrapper = ((...args: Parameters<F>) => runWithMode(null, args)) as SqliteTransaction<F>;
    wrapper.default = (...args: Parameters<F>) => runWithMode(null, args);
    wrapper.deferred = (...args: Parameters<F>) => runWithMode("DEFERRED", args);
    wrapper.immediate = (...args: Parameters<F>) => runWithMode("IMMEDIATE", args);
    wrapper.exclusive = (...args: Parameters<F>) => runWithMode("EXCLUSIVE", args);
    return wrapper;
  }

  close(): void {
    if (this._closed) return;
    this._closed = true;
    this._stmtCache.clear();
    try {
      if (this.raw.isOpen) {
        this.raw.close();
      }
    } catch {
      // Already closed
    }
  }
}

export namespace SqliteDatabase {
  export type Database = SqliteDatabase;
  export type Statement<BindParameters extends unknown[] | Record<string, unknown> = any[], Result = any> = SqliteStatement<
    BindParameters,
    Result
  >;
  export type RunResult = SqliteRunResult;
  export type Options = SqliteOpenOptions;
}

export type Database = SqliteDatabase;
export default SqliteDatabase;

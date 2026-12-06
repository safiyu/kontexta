import type { getDatabase } from "kxta-core";

type Db = ReturnType<typeof getDatabase>;

export class TtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 64
  ) {}

  private isBypassed(): boolean {
    return Boolean(process.env.VITEST) || process.env.NODE_ENV === "test";
  }

  get(key: string): T | undefined {
    if (this.isBypassed()) return undefined;
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (Date.now() > hit.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.isBypassed()) return;
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}

function safeScalar(db: Db, sql: string, fallback: string): string {
  try {
    const row = db.prepare(sql).get() as Record<string, unknown> | undefined;
    if (!row) return fallback;
    return Object.values(row).map((v) => String(v ?? "")).join(",");
  } catch {
    return fallback;
  }
}

/**
 * Cheap change signature for everything the graph / hygiene payloads derive from:
 * file rows (count + newest update + path-length sum catches renames/moves), tag
 * assignments (tag edits do NOT touch files.updated_at), registered projects, and
 * stored embeddings (semantic edges).
 */
export function getFilesFingerprint(db: Db): string {
  const files = safeScalar(
    db,
    "SELECT COUNT(*) AS n, COALESCE(MAX(updated_at), '') AS u, COALESCE(SUM(LENGTH(path)), 0) AS p FROM files",
    "0,,0"
  );
  const tags = safeScalar(
    db,
    "SELECT COUNT(*) AS n, COALESCE(SUM(file_id * 31 + tag_id), 0) AS s FROM file_tags",
    "0,0"
  );
  const projects = safeScalar(
    db,
    "SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS m, COALESCE(SUM(LENGTH(name)), 0) AS l FROM projects",
    "0,0,0"
  );
  const embeds = safeScalar(
    db,
    "SELECT COUNT(*) AS n FROM file_chunks WHERE embedding IS NOT NULL",
    "0"
  );
  return `${files}|${tags}|${projects}|${embeds}`;
}

export function getHygieneFingerprint(db: Db): string {
  const dismissals = safeScalar(db, "SELECT COUNT(*) AS n FROM hygiene_dismissals", "0");
  return `${getFilesFingerprint(db)}|${dismissals}`;
}

export function getActionsFingerprint(db: Db): string {
  const dismissals = safeScalar(
    db,
    "SELECT COUNT(*) AS n, COALESCE(MAX(created_at), '') AS c FROM action_dismissals",
    "0,",
  );
  return `${getFilesFingerprint(db)}|${dismissals}`;
}

export const graphCache = new TtlCache<unknown>(20_000, 32);
export const hygieneCache = new TtlCache<unknown>(15_000, 24);
export const actionsCache = new TtlCache<unknown>(15_000, 32);
export const welcomeStatsCache = new TtlCache<unknown>(15_000, 8);

export function invalidateHygieneCache(): void {
  hygieneCache.clear();
}

export function invalidateActionsCache(): void {
  actionsCache.clear();
}

export function invalidateWelcomeStatsCache(): void {
  welcomeStatsCache.clear();
}

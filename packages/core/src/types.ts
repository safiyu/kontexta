/**
 * Shared TypeScript interfaces for Kontexta
 */

export type StorageType = "local" | "reference" | "backup";
export type Destination = "knowledge" | "project" | "kontexta";

// Authority-axis file class, orthogonal to StorageType — 'dictionary' here is unrelated to storage_type='reference'; legacy uncategorised KB files are null.
export type ContentClass = "dictionary" | "note" | "journal" | "project";

export interface FileRecord {
  id: number;
  path: string;
  title: string;
  project_id: number | null;
  storage_type: StorageType;
  content_class: ContentClass | null;
  source_path: string | null;
  content_hash: string | null;
  /** Inline content for local/internal storage (migration 020). */
  content?: string | null;
  /** Exact UTF-8 byte length of inline `content` when requested via metadata-only listing. */
  content_bytes?: number | null;
  /** Character count of inline `content` (metadata-only listing); used for the ASCII-vs-multibyte token heuristic. */
  content_chars?: number | null;
  /** Global id `<localId>@<machineId>` (migration 013). */
  gid: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectRecord {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  path: string | null;
  remote_url: string | null;
  /** Global id `<localId>@<machineId>` (migration 013). */
  gid: string | null;
  created_at: string;
}

export interface TagRecord {
  id: number;
  name: string;
  color: string | null;
}

export interface FileTagRecord {
  file_id: number;
  tag_id: number;
}

export interface FavoriteRecord {
  file_id: number;
  created_at: string;
}

export interface UserRecord {
  id: number;
  name: string;
  email: string | null;
  created_at: string;
}

export interface FileFilters {
  project_id?: number | null;
  tag?: string;
  favorite?: boolean;
  folder?: string;
  storage_type?: StorageType;
  content_class?: ContentClass | null;
  untagged?: boolean;
  limit?: number;
  offset?: number;
  /** When set, scope folder matching to paths under this project root. */
  project_path?: string;
  /** Exact path match filter. */
  path?: string;
  /** Set false to omit full `content` column and return `content_bytes` instead (default true). */
  include_content?: boolean;
}

export interface SearchFilters {
  query: string;
  project_id?: number | null;
  tags?: string[];
  favorite?: boolean;
  content_class?: ContentClass | null;
  /**
   * Max number of FTS results to return. Defaults to 50 (the historical hard
   * cap). bundleSearch overrides this so a large token budget can include
   * more than 50 files.
   */
  limit?: number;
  /**
   * When true, skip dictionary-first reordering and return raw BM25 order.
   * Useful for feeding an unbiased candidate pool to the cross-encoder reranker.
   */
  raw_bm25_order?: boolean;
  /** When true, exclude journal files from SQL search results before LIMIT. */
  exclude_journal?: boolean;
}

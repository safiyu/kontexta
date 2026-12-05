import type { ContentClass } from "../types.js";

export type HarvestedItemKind = "action" | "question";
export type HarvestedItemStatus = "open" | "done" | "dismissed";
export type HarvestedItemSource = "checkbox" | "marker" | "section";
export type HarvestedItemPriority = "p0" | "p1" | "p2" | "high" | "medium" | "low" | null;

export interface ParsedActionLine {
  line: number;
  line_hash: string;
  occurrence: number;
  kind: HarvestedItemKind;
  status: "open" | "done";
  source: HarvestedItemSource;
  marker: string | null;
  text: string;
  raw_line: string;
  section: string | null;
  owners: string[];
  due_date: string | null;
  priority: HarvestedItemPriority;
}

export interface HarvestedItem extends Omit<ParsedActionLine, "status"> {
  item_key: string;
  file_id: number;
  file_title: string;
  file_path: string;
  project_id: number | null;
  project_name: string | null;
  content_class: ContentClass | null;
  tags: string[];
  status: HarvestedItemStatus;
  is_overdue: boolean;
  is_stale: boolean;
  age_days: number;
  dismissed: boolean;
  dismissed_reason: string | null;
  file_updated_at: string;
}

export interface HarvestActionsOptions {
  /** Scope: numeric project id, `null` for KB-only files, or `undefined` for all files. */
  project_id?: number | null;
  tag?: string;
  owner?: string;
  kind?: HarvestedItemKind;
  /** Explicit status filter, or `"all"`. Omit to default to `"open"` (or `include_done` / `include_dismissed`). */
  status?: HarvestedItemStatus | "all";
  include_journal?: boolean;
  include_done?: boolean;
  include_dismissed?: boolean;
  stale_days?: number;
  query?: string;
  limit?: number;
}

export interface HarvestActionsSummary {
  total_scanned_files: number;
  open_total: number;
  open_actions: number;
  open_questions: number;
  done_total: number;
  dismissed_total: number;
  overdue_total: number;
  stale_total: number;
  attention_total: number;
}

export interface HarvestActionsFacets {
  owners: Array<{ name: string; count: number }>;
  tags: Array<{ name: string; count: number }>;
  projects: Array<{ id: number | null; name: string; count: number }>;
}

export interface HarvestActionsResult {
  items: HarvestedItem[];
  summary: HarvestActionsSummary;
  facets: HarvestActionsFacets;
}

export interface OpenActionsCount {
  open_total: number;
  open_actions: number;
  open_questions: number;
}

export type ResolveActionType = "complete" | "reopen" | "answer";

export interface ResolveActionInput {
  file_id: number;
  line: number;
  line_hash?: string;
  action: ResolveActionType;
  answer?: string;
  dataDir?: string;
}

export interface ResolveActionResult {
  updated: boolean;
  file_id: number;
  line: number;
  previous_line: string;
  new_line: string;
  new_line_hash: string;
}

export interface ActionDismissalRecord {
  item_key: string;
  reason: string | null;
  created_at: string;
}

import { z } from "zod";
import {
  dismissHarvestedAction,
  getDataDir,
  harvestActions,
  listProjects,
  resolveHarvestedAction,
  undismissHarvestedAction,
  type HarvestedItemKind,
  type HarvestedItemStatus,
} from "kxta-core";

function errorResult(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
  };
}

function ok(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function resolveProjectScope(projectRef?: string): number | null | undefined {
  if (!projectRef || !projectRef.trim()) return undefined;
  const trimmed = projectRef.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "kb" || lower === "knowledge" || lower === "knowledge_base") {
    return null;
  }

  const projects = listProjects();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    const byId = projects.find((p) => p.id === id);
    if (byId) return byId.id;
  }
  const byNameOrSlug = projects.find(
    (p) => p.name.toLowerCase() === lower || p.slug.toLowerCase() === lower,
  );
  if (byNameOrSlug) return byNameOrSlug.id;
  throw new Error(`Unknown project reference: ${JSON.stringify(projectRef)}`);
}

export function registerActionsTools(server: any): void {
  server.tool(
    "actions_list",
    "Read-only; no side effects, auth, or rate limits. Harvest open or resolved action items (`- [ ]`, `TODO:`, `ACTION:`, `NEXT:`, `FIXME:`) and open questions (`OPEN QUESTION:`, `QUESTION:`, `TBD:`, `DECISION NEEDED:`, and bullets under Open Questions headings) across indexed Markdown files. Returns `{items, summary, facets}` with file provenance (`file_id`, `line`, `line_hash`, `owners`, `due_date`, `is_overdue`, `is_stale`).",
    {
      project: z
        .string()
        .optional()
        .describe("Optional project name, slug, numeric id, or 'kb' for Knowledge Base only."),
      tag: z.string().optional().describe("Optional tag filter."),
      owner: z.string().optional().describe("Optional @owner handle filter (with or without @)."),
      kind: z.enum(["action", "question"]).optional().describe("Filter to action items or open questions."),
      status: z
        .enum(["open", "done", "dismissed", "all"])
        .optional()
        .describe("Status filter (defaults to 'open')."),
      include_journal: z
        .boolean()
        .optional()
        .describe("Include journal/* entries (excluded by default)."),
      stale_days: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Threshold in days before an open item is flagged stale (default 14)."),
      query: z.string().optional().describe("Case-insensitive text filter across item text, file path, section, and tags."),
      limit: z.number().int().positive().max(2000).optional().describe("Maximum items to return (default 500)."),
    },
    async (input: {
      project?: string;
      tag?: string;
      owner?: string;
      kind?: HarvestedItemKind;
      status?: HarvestedItemStatus | "all";
      include_journal?: boolean;
      stale_days?: number;
      query?: string;
      limit?: number;
    }) => {
      try {
        const project_id = resolveProjectScope(input.project);
        const result = harvestActions({
          project_id,
          tag: input.tag,
          owner: input.owner,
          kind: input.kind,
          status: input.status,
          include_journal: input.include_journal,
          stale_days: input.stale_days,
          query: input.query,
          limit: input.limit,
        });
        return ok(result);
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.tool(
    "actions_resolve",
    "SIDE-EFFECTFUL. Complete, reopen, or answer a harvested action item or open question directly in its source Markdown file via `updateFile` (checked by `line_hash` so concurrent edits cannot modify the wrong line). Returns `{updated, file_id, line, previous_line, new_line, new_line_hash}`.",
    {
      file_id: z.number().int().positive().describe("Source file id from `actions_list`."),
      line: z.number().int().positive().describe("1-based line number from `actions_list`."),
      line_hash: z
        .string()
        .optional()
        .describe("Optional 12-char `line_hash` guard from `actions_list` to verify or relocate shifted lines."),
      action: z
        .enum(["complete", "reopen", "answer"])
        .describe("Transition to apply: mark done, reopen, or record an answer."),
      answer: z
        .string()
        .optional()
        .describe("Resolution or answer text (required for action='answer'; optional note for 'complete')."),
    },
    async (input: {
      file_id: number;
      line: number;
      line_hash?: string;
      action: "complete" | "reopen" | "answer";
      answer?: string;
    }) => {
      try {
        const result = await resolveHarvestedAction({
          file_id: input.file_id,
          line: input.line,
          line_hash: input.line_hash,
          action: input.action,
          answer: input.answer,
          dataDir: getDataDir(),
        });
        return ok(result);
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  server.tool(
    "actions_dismiss",
    "SIDE-EFFECTFUL. Dismiss a harvested action/question `item_key` so it stays hidden from the default open queue without modifying the source note, or restore it with `dismiss: false`.",
    {
      item_key: z.string().min(1).describe("Stable `item_key` from `actions_list`."),
      dismiss: z.boolean().optional().default(true).describe("True to dismiss; false to restore."),
      reason: z.string().optional().describe("Optional dismissal note."),
    },
    async (input: { item_key: string; dismiss?: boolean; reason?: string }) => {
      try {
        if (input.dismiss === false) {
          const restored = undismissHarvestedAction(input.item_key);
          return ok({ item_key: input.item_key, dismissed: false, restored });
        }
        const record = dismissHarvestedAction(input.item_key, input.reason);
        return ok({ dismissed: true, record });
      } catch (e) {
        return errorResult(e);
      }
    },
  );
}

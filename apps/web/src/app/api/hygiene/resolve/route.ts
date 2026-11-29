import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import {
  dismissHygieneItem,
  editStaleReferenceLine,
  replaceStaleReference,
  resolveDuplicateFiles,
  undismissHygieneItem,
  type HygieneIssueKind,
} from "kxta-core";
import { DATA_DIR, ensureDbInitialized } from "@/lib/db-init";
import { invalidateHygieneCache } from "@/lib/route-cache";

const VALID_KINDS = new Set<HygieneIssueKind>(["duplicate", "overlap", "stale"]);

function isPositiveInt(val: unknown): val is number {
  return typeof val === "number" && Number.isInteger(val) && val > 0;
}

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const action = body?.action;

  try {
    if (action === "dismiss" || action === "undismiss") {
      const kind = body?.kind as HygieneIssueKind;
      const itemKey = typeof body?.item_key === "string" ? body.item_key.trim() : "";
      if (!VALID_KINDS.has(kind) || !itemKey) {
        return NextResponse.json(
          { error: "kind ('duplicate'|'overlap'|'stale') and non-empty item_key are required" },
          { status: 400 }
        );
      }

      if (action === "dismiss") {
        const reason = typeof body?.reason === "string" ? body.reason : null;
        dismissHygieneItem(kind, itemKey, reason);
        invalidateHygieneCache();
        return NextResponse.json({ ok: true });
      }
      const restored = undismissHygieneItem(kind, itemKey);
      invalidateHygieneCache();
      return NextResponse.json({ ok: true, restored });
    }

    if (action === "keep" || action === "merge") {
      const keepId = body?.keep_id;
      const removeId = body?.remove_id;
      if (!isPositiveInt(keepId) || !isPositiveInt(removeId) || keepId === removeId) {
        return NextResponse.json(
          { error: "keep_id and remove_id must be distinct positive integers" },
          { status: 400 }
        );
      }
      const mergedContent =
        typeof body?.merged_content === "string" ? body.merged_content : undefined;
      const copyTags = body?.copy_tags !== false;

      const result = await resolveDuplicateFiles({
        keepId,
        removeId,
        mode: action,
        mergedContent,
        copyTags,
        dataDir: DATA_DIR,
      });
      invalidateHygieneCache();
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "replace_ref") {
      const fileId = body?.file_id;
      const oldPath = typeof body?.old_path === "string" ? body.old_path.trim() : "";
      const newPath = typeof body?.new_path === "string" ? body.new_path.trim() : "";
      if (!isPositiveInt(fileId) || !oldPath || !newPath) {
        return NextResponse.json(
          { error: "file_id, old_path, and new_path are required" },
          { status: 400 }
        );
      }

      const result = await replaceStaleReference({
        fileId,
        oldPath,
        newPath,
        applyToAllFiles: Boolean(body?.apply_to_all),
        includeJournal: Boolean(body?.include_journal),
        dataDir: DATA_DIR,
      });
      invalidateHygieneCache();
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "edit_ref_line") {
      const fileId = body?.file_id;
      const line = body?.line;
      const lineAction = body?.line_action;
      if (
        !isPositiveInt(fileId) ||
        !isPositiveInt(line) ||
        (lineAction !== "remove_line" && lineAction !== "replace_line")
      ) {
        return NextResponse.json(
          { error: "file_id, line, and line_action ('remove_line'|'replace_line') are required" },
          { status: 400 }
        );
      }

      const newLine = typeof body?.new_line === "string" ? body.new_line : undefined;
      await editStaleReferenceLine({
        fileId,
        line,
        action: lineAction,
        newLine,
        dataDir: DATA_DIR,
      });
      invalidateHygieneCache();
      return NextResponse.json({ ok: true, file_id: fileId, line, line_action: lineAction });
    }

    return NextResponse.json({ error: `Unsupported action: ${String(action)}` }, { status: 400 });
  } catch (e: any) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/not found/i.test(msg)) {
      return NextResponse.json({ error: msg }, { status: 404 });
    }
    if (/must|required|out of bounds|invalid/i.test(msg)) {
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    console.error("[api/hygiene/resolve] failed:", e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

import { checkAuth } from "@/lib/auth";
import { ensureDbInitialized } from "@/lib/db-init";
import { graphCache, invalidateActionsCache, invalidateHygieneCache } from "@/lib/route-cache";
import { broadcastBadges } from "@/lib/websocket";
import {
  ActionLineConflictError,
  createEntity,
  createEvent,
  dismissHarvestedAction,
  getDataDir,
  getEntity,
  getEntityByName,
  resolveHarvestedAction,
  undismissHarvestedAction,
} from "kxta-core";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  ensureDbInitialized();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }

  const b = (body ?? {}) as Record<string, unknown>;
  const operation = typeof b.operation === "string" ? b.operation : "";

  try {
    if (operation === "complete" || operation === "reopen" || operation === "answer") {
      const file_id = typeof b.file_id === "number" ? b.file_id : Number(b.file_id);
      const line = typeof b.line === "number" ? b.line : Number(b.line);
      const line_hash = typeof b.line_hash === "string" ? b.line_hash : undefined;
      const answer = typeof b.answer === "string" ? b.answer : undefined;

      if (!Number.isInteger(file_id) || file_id <= 0 || !Number.isInteger(line) || line <= 0) {
        return NextResponse.json(
          { error: "file_id and 1-based line number are required" },
          { status: 400 },
        );
      }

      const result = await resolveHarvestedAction({
        file_id,
        line,
        line_hash,
        action: operation,
        answer,
        dataDir: getDataDir(),
      });

      invalidateActionsCache();
      invalidateHygieneCache();
      graphCache.clear();
      broadcastBadges();
      return NextResponse.json(result);
    }

    if (operation === "dismiss" || operation === "undismiss") {
      const item_key = typeof b.item_key === "string" ? b.item_key.trim() : "";
      if (!item_key) {
        return NextResponse.json({ error: "item_key is required" }, { status: 400 });
      }

      if (operation === "dismiss") {
        const reason = typeof b.reason === "string" ? b.reason : undefined;
        const record = dismissHarvestedAction(item_key, reason);
        invalidateActionsCache();
        broadcastBadges();
        return NextResponse.json({ dismissed: true, record });
      } else {
        const restored = undismissHarvestedAction(item_key);
        invalidateActionsCache();
        broadcastBadges();
        return NextResponse.json({ dismissed: false, restored, item_key });
      }
    }

    if (operation === "promote_calendar") {
      const title = typeof b.title === "string" ? b.title.trim() : "";
      const starts_at = typeof b.starts_at === "string" ? b.starts_at : "";
      const ends_at = typeof b.ends_at === "string" ? b.ends_at : "";
      const type =
        typeof b.type === "string" && b.type.trim() ? b.type.trim() : "action_item";
      const notes = typeof b.notes === "string" ? b.notes : undefined;
      const original_timezone =
        typeof b.original_timezone === "string" ? b.original_timezone : undefined;

      if (!title || !starts_at || !ends_at) {
        return NextResponse.json(
          { error: "title, starts_at, and ends_at are required" },
          { status: 400 },
        );
      }

      let entity =
        typeof b.entity_id === "number" && Number.isInteger(b.entity_id) && b.entity_id > 0
          ? getEntity(b.entity_id)
          : null;

      if (typeof b.entity_id === "number" && !entity) {
        return NextResponse.json(
          { error: `Unknown calendar entity: ${b.entity_id}` },
          { status: 404 },
        );
      }

      if (!entity) {
        const entityName =
          typeof b.entity_name === "string" && b.entity_name.trim()
            ? b.entity_name.trim()
            : "Action Items";
        entity =
          getEntityByName(entityName) ??
          createEntity({
            name: entityName,
            kind: "tasks",
            notes: "Auto-created for promoted action items",
          });
      }

      const event = createEvent({
        entity_id: entity.id,
        type,
        title,
        notes,
        starts_at,
        ends_at,
        original_timezone,
        source: "actions",
      });

      return NextResponse.json({ event, entity }, { status: 201 });
    }

    return NextResponse.json(
      {
        error:
          "Invalid operation. Expected complete, reopen, answer, dismiss, undismiss, or promote_calendar.",
      },
      { status: 400 },
    );
  } catch (error: any) {
    if (error instanceof ActionLineConflictError || error?.code === "LINE_CONFLICT") {
      return NextResponse.json(
        { error: error?.message ?? "Line conflict", code: "LINE_CONFLICT" },
        { status: 409 },
      );
    }
    const msg = error?.message ?? "Failed to apply action operation";
    const status = /not found/i.test(msg) ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

import { createHash } from "node:crypto";
import type {
  HarvestedItemKind,
  HarvestedItemPriority,
  HarvestedItemSource,
  ParsedActionLine,
} from "./types.js";

const QUESTION_SECTION_RE =
  /^(?:open\s+questions?|questions?|decisions?\s+needed|unresolved\s+questions?|blockers?)\b/i;

const CHECKBOX_RE = /^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(.+)$/;
const ACTION_MARKER_RE =
  /^\s*(?:[-*+]|\d+\.|>)?\s*(?:\*\*)?(TODO|ACTION ITEM|ACTION|NEXT|FIXME)(?:\*\*)?\s*:\s*(.+)$/i;
const QUESTION_MARKER_RE =
  /^\s*(?:[-*+]|\d+\.|>)?\s*(?:\*\*)?(OPEN QUESTION|DECISION NEEDED|QUESTION|TBD|Q)(?:\*\*)?\s*:\s*(.+)$/i;
const BULLET_RE = /^\s*(?:[-*+]|\d+\.)\s+(.+)$/;

const INLINE_ACTION_MARKER_RE =
  /^(?:\*\*)?(TODO|ACTION ITEM|ACTION|NEXT|FIXME)(?:\*\*)?\s*:\s*(.+)$/i;
const INLINE_QUESTION_MARKER_RE =
  /^(?:\*\*)?(OPEN QUESTION|DECISION NEEDED|QUESTION|TBD|Q)(?:\*\*)?\s*:\s*(.+)$/i;

const OWNER_RE = /(?:^|[\s([,])@([a-zA-Z0-9][a-zA-Z0-9._-]{0,31})\b/g;
const DUE_DATE_RE = /(?:\bdue\s*:\s*|📅\s*)(\d{4}-\d{2}-\d{2})\b/i;
const PRIORITY_P_RE = /\b(P0|P1|P2)\b/i;
const PRIORITY_WORD_RE = /(?:\[|!)(high|medium|low)\]?\b/i;

/**
 * Compute a stable 12-character hex fingerprint for a trimmed markdown source line.
 */
export function hashActionLine(rawLine: string): string {
  return createHash("sha256").update(rawLine.trim()).digest("hex").slice(0, 12);
}

/**
 * Return true if the line text already carries a completion or resolution suffix.
 */
export function isLineMarkedResolved(text: string): boolean {
  const trimmed = text.trim();
  if (/\s+(?:—|--|-)\s*Resolved\s*:/i.test(trimmed)) return true;
  if (/\[(?:DONE|RESOLVED)\]\s*$/i.test(trimmed)) return true;
  if (/^~~.+~~$/.test(trimmed)) return true;
  return false;
}

function extractOwners(body: string): string[] {
  const seen = new Set<string>();
  OWNER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = OWNER_RE.exec(body)) !== null) {
    seen.add(match[1].toLowerCase());
  }
  return Array.from(seen);
}

function extractDueDate(body: string): string | null {
  const match = DUE_DATE_RE.exec(body);
  return match ? match[1] : null;
}

function extractPriority(body: string): HarvestedItemPriority {
  const pMatch = PRIORITY_P_RE.exec(body);
  if (pMatch) {
    return pMatch[1].toLowerCase() as HarvestedItemPriority;
  }
  const wMatch = PRIORITY_WORD_RE.exec(body);
  if (wMatch) {
    return wMatch[1].toLowerCase() as HarvestedItemPriority;
  }
  return null;
}

function skipLeadingFrontmatter(lines: string[]): number {
  if (lines.length === 0 || lines[0].trim() !== "---") {
    return 0;
  }
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "---" || trimmed === "...") {
      return i + 1;
    }
  }
  return 0;
}

function buildParsedLine(
  rawLine: string,
  lineNumber: number,
  section: string | null,
  kind: HarvestedItemKind,
  status: "open" | "done",
  source: HarvestedItemSource,
  marker: string | null,
  body: string,
  hashCounts: Map<string, number>,
): ParsedActionLine {
  const lineHash = hashActionLine(rawLine);
  const occurrence = hashCounts.get(lineHash) ?? 0;
  hashCounts.set(lineHash, occurrence + 1);

  return {
    line: lineNumber,
    line_hash: lineHash,
    occurrence,
    kind,
    status,
    source,
    marker,
    text: body.trim(),
    raw_line: rawLine,
    section,
    owners: extractOwners(body),
    due_date: extractDueDate(body),
    priority: extractPriority(body),
  };
}

/**
 * Extract action items and open questions from raw Markdown content while
 * ignoring leading YAML frontmatter and fenced code blocks.
 */
export function parseMarkdownActions(content: string): ParsedActionLine[] {
  if (!content) return [];
  const lines = content.split(/\r?\n/);
  const startIdx = skipLeadingFrontmatter(lines);

  const results: ParsedActionLine[] = [];
  const hashCounts = new Map<string, number>();

  let currentSection: string | null = null;
  let questionSectionLevel: number | null = null;
  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;

  for (let i = startIdx; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Track fenced code blocks accurately (matching fence character and >= length)
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as "`" | "~";
      if (!fenceChar) {
        fenceChar = ch;
        fenceLen = marker.length;
        continue;
      } else if (ch === fenceChar && marker.length >= fenceLen && trimmed === marker) {
        fenceChar = null;
        fenceLen = 0;
        continue;
      }
    }
    if (fenceChar) continue;

    // Track Markdown headings and question sections; headings themselves are not items
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      currentSection = headingText;
      if (QUESTION_SECTION_RE.test(headingText)) {
        questionSectionLevel = level;
      } else if (questionSectionLevel !== null && level <= questionSectionLevel) {
        questionSectionLevel = null;
      }
      continue;
    }

    if (!trimmed) continue;

    // Rule 1: GFM checkbox item
    const checkboxMatch = CHECKBOX_RE.exec(rawLine);
    if (checkboxMatch) {
      const status: "open" | "done" = checkboxMatch[1].toLowerCase() === "x" ? "done" : "open";
      let body = checkboxMatch[2].trim();
      let kind: HarvestedItemKind = questionSectionLevel !== null ? "question" : "action";
      let marker: string | null = null;

      const qInline = INLINE_QUESTION_MARKER_RE.exec(body);
      if (qInline) {
        kind = "question";
        marker = qInline[1].toUpperCase();
        body = qInline[2].trim();
      } else {
        const aInline = INLINE_ACTION_MARKER_RE.exec(body);
        if (aInline) {
          marker = aInline[1].toUpperCase();
          body = aInline[2].trim();
        }
      }

      if (body) {
        results.push(
          buildParsedLine(rawLine, i + 1, currentSection, kind, status, "checkbox", marker, body, hashCounts),
        );
      }
      continue;
    }

    // Rule 2: Explicit question or action markers
    const qMarkerMatch = QUESTION_MARKER_RE.exec(rawLine);
    if (qMarkerMatch) {
      const marker = qMarkerMatch[1].toUpperCase();
      const body = qMarkerMatch[2].trim();
      if (body) {
        const status: "open" | "done" = isLineMarkedResolved(body) ? "done" : "open";
        results.push(
          buildParsedLine(rawLine, i + 1, currentSection, "question", status, "marker", marker, body, hashCounts),
        );
      }
      continue;
    }

    const aMarkerMatch = ACTION_MARKER_RE.exec(rawLine);
    if (aMarkerMatch) {
      const marker = aMarkerMatch[1].toUpperCase();
      const body = aMarkerMatch[2].trim();
      if (body) {
        const status: "open" | "done" = isLineMarkedResolved(body) ? "done" : "open";
        results.push(
          buildParsedLine(rawLine, i + 1, currentSection, "action", status, "marker", marker, body, hashCounts),
        );
      }
      continue;
    }

    // Rule 3: Bullets inside an Open Questions / Decisions Needed / Blockers section
    if (questionSectionLevel !== null) {
      const bulletMatch = BULLET_RE.exec(rawLine);
      if (bulletMatch) {
        const body = bulletMatch[1].trim();
        if (body) {
          const status: "open" | "done" = isLineMarkedResolved(body) ? "done" : "open";
          results.push(
            buildParsedLine(rawLine, i + 1, currentSection, "question", status, "section", null, body, hashCounts),
          );
        }
      }
    }
  }

  return results;
}

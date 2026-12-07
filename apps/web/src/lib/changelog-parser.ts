export interface ChangelogItem {
  title: string | null;
  body: string;
  raw: string;
}

export interface ChangelogGroup {
  category: string;
  items: ChangelogItem[];
}

export interface ChangelogRelease {
  version: string;
  date: string | null;
  groups: ChangelogGroup[];
  raw: string;
}

export interface ParsedChangelog {
  releases: ChangelogRelease[];
  totalReleases: number;
}

function splitLeadTitle(rawText: string): ChangelogItem {
  const trimmed = rawText.trim();
  const boldMatch = /^\*\*([^*]+?)\*\*(.*)$/.exec(trimmed);
  if (!boldMatch) {
    return { title: null, body: trimmed, raw: trimmed };
  }

  const inside = boldMatch[1].trim();
  const after = boldMatch[2];

  // Mid-sentence comma clause (e.g. `**Foo,** and bar...`) stays intact.
  if (inside.endsWith(",")) {
    return { title: null, body: trimmed, raw: trimmed };
  }

  // Punctuated lead-in (`**Title.** Rest` or `**Title:** rest`) splits cleanly.
  if (inside.endsWith(".") || inside.endsWith(":")) {
    const cleanTitle = inside.replace(/[.:]+$/, "").trim();
    return {
      title: cleanTitle || null,
      body: after.trim(),
      raw: trimmed,
    };
  }

  // Explicit delimiter after bold (`**Title** — Rest` / `**Title**: Rest` / `**Title** - Rest`).
  const sepMatch = /^(?:\s*[—–:]|\s+-)\s*(.+)$/.exec(after);
  if (sepMatch) {
    return {
      title: inside || null,
      body: sepMatch[1].trim(),
      raw: trimmed,
    };
  }

  // Standalone bold item with nothing after it.
  if (after.trim() === "") {
    return {
      title: inside || null,
      body: "",
      raw: trimmed,
    };
  }

  // Mid-sentence bold subject (e.g. ``**`tool`** reports ...``) stays intact.
  return {
    title: null,
    body: trimmed,
    raw: trimmed,
  };
}

function parseReleaseBlock(block: string): ChangelogRelease | null {
  const lines = block.split("\n");
  const headerLine = lines[0]?.trim() ?? "";
  const headerMatch = /^##\s+v?([^\s(]+)(?:\s*\(([^)]+)\))?/.exec(headerLine);
  if (!headerMatch) return null;

  const version = headerMatch[1].trim();
  const date = headerMatch[2]?.trim() || null;

  const groups: ChangelogGroup[] = [];
  let currentGroup: ChangelogGroup | null = null;
  let pendingBullet: string | null = null;

  const flushBullet = () => {
    if (pendingBullet === null) return;
    if (!currentGroup) {
      currentGroup = { category: "General", items: [] };
      groups.push(currentGroup);
    }
    currentGroup.items.push(splitLeadTitle(pendingBullet));
    pendingBullet = null;
  };

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const catMatch = /^###\s+(.+?)\s*$/.exec(line);
    if (catMatch) {
      flushBullet();
      const cat = catMatch[1].trim();
      let existing = groups.find((g) => g.category.toLowerCase() === cat.toLowerCase());
      if (!existing) {
        existing = { category: cat, items: [] };
        groups.push(existing);
      }
      currentGroup = existing;
      continue;
    }

    const bulletMatch = /^[-*]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      flushBullet();
      pendingBullet = bulletMatch[1].trim();
      continue;
    }

    if (pendingBullet !== null && /^\s+\S/.test(line)) {
      pendingBullet = `${pendingBullet} ${line.trim()}`;
      continue;
    }

    if (line.trim() === "") {
      flushBullet();
    }
  }
  flushBullet();

  return {
    version,
    date,
    groups: groups.filter((g) => g.items.length > 0),
    raw: block.trim(),
  };
}

/**
 * Parse a Keep-a-Changelog style markdown document into structured releases
 * grouped by category (Added, Changed, Fixed, etc.).
 */
export function parseChangelog(markdown: string, maxReleases = 25): ParsedChangelog {
  if (!markdown || !markdown.trim()) {
    return { releases: [], totalReleases: 0 };
  }

  const normalized = markdown.replace(/\r\n?/g, "\n");
  const blocks = normalized
    .split(/\n(?=##\s+)/)
    .map((b) => b.trim())
    .filter((b) => /^##\s+/.test(b));

  const totalReleases = blocks.length;
  const sliceLimit = maxReleases > 0 ? maxReleases : blocks.length;
  const releases: ChangelogRelease[] = [];
  for (const block of blocks.slice(0, sliceLimit)) {
    const parsed = parseReleaseBlock(block);
    if (parsed) releases.push(parsed);
  }

  return { releases, totalReleases };
}

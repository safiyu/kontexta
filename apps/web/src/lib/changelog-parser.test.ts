import { describe, it, expect } from "vitest";
import { parseChangelog } from "./changelog-parser";

describe("parseChangelog", () => {
  it("parses releases, dates, categories, bold lead-ins, and continuation lines", () => {
    const md = `# Changelog

## 8.2.3 (2026-12-06)

### Added

- **Redesigned About dialog.** Two-pane release notes browser with search
  and category filters.

### Fixed

- **Windows CI path test.** Replaced hardcoded slashes with path.join().
- Plain fix line without bold title.

## 8.2.0 (2026-12-05)

### Changed

- **Vector slab cache.** Zero-copy buffer view.
`;

    const parsed = parseChangelog(md, 10);
    expect(parsed.totalReleases).toBe(2);
    expect(parsed.releases).toHaveLength(2);

    const latest = parsed.releases[0];
    expect(latest.version).toBe("8.2.3");
    expect(latest.date).toBe("2026-12-06");
    expect(latest.groups).toHaveLength(2);
    expect(latest.groups[0].category).toBe("Added");
    expect(latest.groups[0].items[0]).toMatchObject({
      title: "Redesigned About dialog",
      body: "Two-pane release notes browser with search and category filters.",
    });
    expect(latest.groups[1].category).toBe("Fixed");
    expect(latest.groups[1].items[1]).toMatchObject({
      title: null,
      body: "Plain fix line without bold title.",
    });
  });

  it("respects maxReleases while reporting full totalReleases count", () => {
    const md = `# Changelog\n\n## 3.0.0 (2026-03-01)\n- One\n\n## 2.0.0 (2026-02-01)\n- Two\n\n## 1.0.0 (2026-01-01)\n- Three\n`;
    const parsed = parseChangelog(md, 2);
    expect(parsed.totalReleases).toBe(3);
    expect(parsed.releases.map((r) => r.version)).toEqual(["3.0.0", "2.0.0"]);
  });

  it("handles empty input cleanly", () => {
    expect(parseChangelog("")).toEqual({ releases: [], totalReleases: 0 });
  });
});

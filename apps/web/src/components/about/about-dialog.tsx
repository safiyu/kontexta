"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Copy, ExternalLink, Search, Sparkles, Tag, X } from "lucide-react";
import type { ChangelogGroup, ChangelogItem, ChangelogRelease } from "@/lib/changelog-parser";
import { MarkdownViewer } from "../content/markdown-viewer";
import { AnimatedLogo } from "../layout/animated-logo";
import { Dialog } from "../ui/dialog";

interface AboutDialogProps {
  open: boolean;
  onClose: () => void;
}

interface AboutLinks {
  github: string;
  releases: string;
  issues: string;
}

interface AboutData {
  name: string;
  author: string;
  version: string;
  license?: string;
  changelog: string;
  releases?: ChangelogRelease[];
  totalReleases?: number;
  links?: AboutLinks;
}

type CategoryFilter = "all" | "Added" | "Changed" | "Fixed";

const CATEGORY_FILTERS: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "Added", label: "Added" },
  { id: "Changed", label: "Changed" },
  { id: "Fixed", label: "Fixed" },
];

const DEFAULT_LINKS: AboutLinks = {
  github: "https://github.com/safiyu/kontexta",
  releases: "https://github.com/safiyu/kontexta/releases",
  issues: "https://github.com/safiyu/kontexta/issues",
};

function categoryBadgeClass(category: string): string {
  const c = category.toLowerCase();
  if (c === "added") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (c === "fixed") {
    return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
  }
  if (c === "security" || c === "removed" || c === "deprecated") {
    return "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  }
  return "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]";
}

function releaseItemCount(r: ChangelogRelease): number {
  return r.groups.reduce((acc, g) => acc + g.items.length, 0);
}

/**
 * Pure React inline markdown renderer for changelog item descriptions.
 * Supports `inline code`, **bold**, and [label](https://...) links without HTML injection.
 */
function renderInlineText(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIndex = 0;
  let key = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const tok = match[0];
    if (tok.startsWith("`") && tok.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="rounded border border-[var(--border)] bg-[var(--bg-tertiary)]/75 px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-[var(--text-primary)]">
          {tok.slice(2, -2)}
        </strong>
      );
    } else {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(tok);
      if (linkMatch) {
        nodes.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)]"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(tok);
      }
    }
    lastIndex = match.index + tok.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function itemMatchesFilter(item: ChangelogItem, release: ChangelogRelease, q: string): boolean {
  if (!q) return true;
  return (
    release.version.toLowerCase().includes(q) ||
    (release.date?.toLowerCase().includes(q) ?? false) ||
    (item.title?.toLowerCase().includes(q) ?? false) ||
    item.body.toLowerCase().includes(q)
  );
}

function filterRelease(
  release: ChangelogRelease,
  category: CategoryFilter,
  query: string
): ChangelogRelease | null {
  const q = query.trim().toLowerCase();
  const groups: ChangelogGroup[] = [];
  for (const g of release.groups) {
    if (category !== "all" && g.category.toLowerCase() !== category.toLowerCase()) {
      continue;
    }
    const items = q ? g.items.filter((it) => itemMatchesFilter(it, release, q)) : g.items;
    if (items.length > 0) {
      groups.push({ category: g.category, items });
    }
  }
  if (groups.length === 0) return null;
  return { ...release, groups };
}

export function AboutDialog({ open, onClose }: AboutDialogProps) {
  const [data, setData] = useState<AboutData | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [copiedVersion, setCopiedVersion] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (open && !data) {
      setLoading(true);
      fetch("/api/about")
        .then((res) => res.json())
        .then((aboutData: AboutData) => {
          setData(aboutData);
          if (aboutData.releases && aboutData.releases.length > 0) {
            const matchCurrent = aboutData.releases.find((r) => r.version === aboutData.version);
            setSelectedVersion(matchCurrent ? matchCurrent.version : aboutData.releases[0].version);
          }
        })
        .catch((error) => {
          console.error("Failed to fetch about data:", error);
        })
        .finally(() => {
          setLoading(false);
        });
    }
  }, [open, data]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const releases = useMemo(() => data?.releases ?? [], [data]);
  const links = data?.links ?? DEFAULT_LINKS;
  const license = data?.license ?? "Apache-2.0";
  const versionText = data?.version || "0.0.0";
  const totalReleases = data?.totalReleases ?? releases.length;

  const isFiltering = query.trim().length > 0 || category !== "all";

  const filteredReleases = useMemo(() => {
    if (!isFiltering) return releases;
    return releases
      .map((r) => filterRelease(r, category, query))
      .filter((r): r is ChangelogRelease => r !== null);
  }, [releases, category, query, isFiltering]);

  const activeRelease = useMemo(() => {
    if (releases.length === 0) return null;
    return releases.find((r) => r.version === selectedVersion) ?? releases[0];
  }, [releases, selectedVersion]);

  const displayedReleases = useMemo(() => {
    if (isFiltering) return filteredReleases;
    return activeRelease ? [activeRelease] : [];
  }, [isFiltering, filteredReleases, activeRelease]);

  const handleCopyVersion = async () => {
    try {
      await navigator.clipboard.writeText(versionText);
      setCopiedVersion(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedVersion(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="About Kontexta" widthClass="max-w-4xl" hideHeader>
      <div className="-m-5 flex flex-col h-[82vh] max-h-[82vh] overflow-hidden text-[var(--text-secondary)]">
        {/* Compact Brand Header */}
        <div className="px-5 py-3.5 pr-12 border-b border-[var(--border)] bg-[var(--bg-secondary)]/80 shrink-0 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <AnimatedLogo size="sm" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold tracking-[2px] font-title text-[var(--text-primary)]">
                  KONTEXTA
                </h2>
                <button
                  type="button"
                  onClick={handleCopyVersion}
                  aria-label="Copy version"
                  title="Copy version"
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)] hover:brightness-110 transition cursor-pointer"
                >
                  <span>v{versionText}</span>
                  {copiedVersion ? (
                    <Check className="w-3 h-3 text-emerald-500" aria-hidden />
                  ) : (
                    <Copy className="w-3 h-3 opacity-75" aria-hidden />
                  )}
                </button>
                <span className="hidden sm:inline-flex items-center rounded border border-[var(--border)] bg-[var(--bg-primary)] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">
                  {license}
                </span>
              </div>
              <p className="text-xs text-[var(--text-tertiary)] truncate mt-0.5">
                Local-first AI context engine · by {data?.author || "Safiyu"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <a
              href={links.github}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm inline-flex items-center gap-1"
            >
              <span>GitHub</span>
              <ExternalLink className="w-3 h-3 opacity-70" aria-hidden />
            </a>
            <a
              href={links.releases}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm inline-flex items-center gap-1"
            >
              <span>Releases</span>
              <ExternalLink className="w-3 h-3 opacity-70" aria-hidden />
            </a>
            <a
              href={links.issues}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex btn btn-sm items-center gap-1"
            >
              <span>Issues</span>
              <ExternalLink className="w-3 h-3 opacity-70" aria-hidden />
            </a>
          </div>
        </div>

        {/* Two-Pane Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Release Index & Filters */}
          {releases.length > 0 && (
            <aside className="md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-[var(--border)] bg-[var(--bg-secondary)]/45 flex flex-col min-h-0">
              <div className="p-3 border-b border-[var(--border)] space-y-2.5 shrink-0">
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-[var(--text-tertiary)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden
                  />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search changelog..."
                    aria-label="Search changelog"
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--bg-primary)] pl-8 pr-7 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Filter by change type">
                  {CATEGORY_FILTERS.map((f) => {
                    const active = category === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCategory(f.id)}
                        className={`rounded-md px-2 py-1 font-mono text-[10.5px] font-medium transition cursor-pointer border ${
                          active
                            ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                            : "border-transparent bg-[var(--bg-primary)]/60 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:border-[var(--border)]"
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Release versions"
                className="flex md:flex-col gap-1 p-2 overflow-x-auto md:overflow-y-auto flex-1 min-h-0"
              >
                {releases.map((r) => {
                  const isSelected = !isFiltering && activeRelease?.version === r.version;
                  const isCurrent = r.version === data?.version;
                  const count = releaseItemCount(r);
                  return (
                    <button
                      key={r.version}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => {
                        setSelectedVersion(r.version);
                        if (isFiltering) {
                          setQuery("");
                          setCategory("all");
                        }
                      }}
                      className={`shrink-0 text-left rounded-lg px-3 py-2 border transition cursor-pointer ${
                        isSelected
                          ? "bg-[var(--accent-soft)] border-[var(--border-strong)] text-[var(--text-primary)]"
                          : "border-transparent hover:bg-[var(--bg-tertiary)]/55 text-[var(--text-secondary)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold flex items-center gap-1.5">
                          <span>v{r.version}</span>
                          {isCurrent && (
                            <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white dark:text-[#09090B]">
                              Current
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-tertiary)]">{count}</span>
                      </div>
                      {r.date && (
                        <div className="mt-0.5 font-mono text-[10px] text-[var(--text-tertiary)]">
                          {r.date}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              {totalReleases > releases.length && (
                <div className="hidden md:block px-3 py-2 border-t border-[var(--border)] text-[11px] text-[var(--text-tertiary)] shrink-0">
                  Showing {releases.length} of {totalReleases} releases ·{" "}
                  <a
                    href={links.releases}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--accent)] hover:underline"
                  >
                    View all
                  </a>
                </div>
              )}
            </aside>
          )}

          {/* Right Release Notes Viewer */}
          <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 bg-[var(--bg-primary)]">
            {loading && (
              <div className="space-y-4">
                <div className="skeleton h-6 w-44" />
                <div className="skeleton h-20 w-full rounded-lg" />
                <div className="skeleton h-20 w-full rounded-lg" />
                <div className="skeleton h-16 w-5/6 rounded-lg" />
              </div>
            )}

            {!loading && releases.length > 0 && displayedReleases.length === 0 && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/40 p-8 text-center">
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  No changelog entries match your filter.
                </p>
                <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                  Try clearing your search or switching back to All change types.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                  }}
                  className="btn btn-sm mt-4"
                >
                  Reset filters
                </button>
              </div>
            )}

            {!loading && displayedReleases.length > 0 && (
              <div className="space-y-8">
                {isFiltering && (
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border)] text-xs text-[var(--text-tertiary)]">
                    <span>
                      Showing{" "}
                      <strong className="text-[var(--text-primary)]">
                        {displayedReleases.reduce((n, r) => n + releaseItemCount(r), 0)}
                      </strong>{" "}
                      matching {category === "all" ? "" : `${category.toLowerCase()} `}changes across{" "}
                      <strong className="text-[var(--text-primary)]">{displayedReleases.length}</strong>{" "}
                      {displayedReleases.length === 1 ? "release" : "releases"}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setCategory("all");
                      }}
                      className="text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}

                {displayedReleases.map((release) => {
                  const isCurrent = release.version === data?.version;
                  return (
                    <section key={release.version} aria-label={`Release ${release.version}`} className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="inline-flex items-center gap-1.5 font-title text-lg font-extrabold text-[var(--text-primary)]">
                            <Sparkles className="w-4 h-4 text-[var(--accent)]" aria-hidden />
                            Release v{release.version}
                          </span>
                          {isCurrent && (
                            <span className="rounded-full border border-[var(--border-strong)] bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
                              Installed
                            </span>
                          )}
                          {release.date && (
                            <span className="font-mono text-xs text-[var(--text-tertiary)]">
                              {release.date}
                            </span>
                          )}
                        </div>
                        <a
                          href={`${links.github}/releases/tag/${release.version}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-tertiary)] hover:text-[var(--accent)] transition-colors"
                        >
                          <Tag className="w-3 h-3" aria-hidden />
                          <span>Tag</span>
                          <ExternalLink className="w-3 h-3" aria-hidden />
                        </a>
                      </div>

                      <div className="space-y-5">
                        {release.groups.map((group) => (
                          <div key={group.category} className="space-y-2.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-bold uppercase tracking-wider ${categoryBadgeClass(
                                  group.category
                                )}`}
                              >
                                {group.category}
                              </span>
                              <span className="font-mono text-[10.5px] text-[var(--text-tertiary)]">
                                {group.items.length}
                              </span>
                            </div>

                            <ul className="space-y-2">
                              {group.items.map((item, idx) => (
                                <li
                                  key={`${release.version}-${group.category}-${idx}`}
                                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/40 px-4 py-3"
                                >
                                  {item.title && (
                                    <div className="text-[13px] font-semibold text-[var(--text-primary)] leading-snug">
                                      {renderInlineText(item.title)}
                                    </div>
                                  )}
                                  {item.body && item.body !== item.title && (
                                    <p
                                      className={`text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed ${
                                        item.title ? "mt-1" : ""
                                      }`}
                                    >
                                      {renderInlineText(item.body)}
                                    </p>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {/* Backwards-compatible Markdown fallback */}
            {!loading && releases.length === 0 && data?.changelog && (
              <MarkdownViewer content={data.changelog} className="prose-sm text-[var(--text-primary)]" />
            )}

            {!loading && releases.length === 0 && !data?.changelog && (
              <div className="py-10 text-center space-y-2">
                <p className="text-sm text-[var(--text-secondary)]">No local changelog found.</p>
                <a
                  href={links.releases}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                >
                  <span>View release notes on GitHub</span>
                  <ExternalLink className="w-3 h-3" aria-hidden />
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-2.5 border-t border-[var(--border)] bg-[var(--bg-secondary)]/60 flex items-center justify-between gap-3 shrink-0">
          <span className="font-mono text-[11px] text-[var(--text-tertiary)]">
            Kontexta v{versionText} · {license} License
          </span>
          <button type="button" onClick={onClose} className="btn btn-md">
            Close
          </button>
        </div>
      </div>
    </Dialog>
  );
}

# Changelog

## 8.2.3 (2026-12-06)

### Added

- **Redesigned About & Release Notes dialog (`AboutDialog` & `/api/about`).** Added `parseChangelog` (`apps/web/src/lib/changelog-parser.ts`) and upgraded `/api/about` to return structured release metadata (`releases`, `totalReleases`, `license`, project links) with live dev reloading and explicit `CHANGELOG.md` copying in `packages/cli/scripts/pack-bundle.mjs`. Redesigned `AboutDialog` with a compact brand header, 1-click version and release-notes copy, left release selector sidebar, instant search and `Added`/`Changed`/`Fixed`/`Breaking` category filters, semantic change badges, explicit fetch error/retry handling, and high-contrast Light/Dark cards.

### Changed

- **Constant SQLite statements via `json_each(?)` (`kxta-core`, `apps/web`).** Replaced dynamic `IN (?, ?, ...)` placeholder lists in `getTagsForFiles`, `GET /api/files` favorites lookup, and `ensureChunksAndEmbeddings` (`fileIds` filter) with `IN (SELECT value FROM json_each(?))` so statement-cache hit rates stay near 100% and large vaults never hit SQLite's bind-parameter limit.
- **SQLite FTS-backed byte/token estimation for project files (`listFiles`).** Added conditional scalar subqueries against `fts_index` when `files.content IS NULL` under `include_content: false`, computing bytes/chars from the indexed FTS row without per-file disk reads while keeping zero FTS lookups for inline Knowledge Base files.
- **Batched vector chunk backfill & single-pass `getEmbeddingStats`.** Collapsed `getEmbeddingStats` from three `file_chunks` table scans into a single conditional aggregate and updated `ensureChunksAndEmbeddings` Step A to fetch metadata first, then resolve bodies per 100-file batch via `LEFT JOIN fts_index` to keep heap bounded.
- **KB actions parser cache & `/api/welcome` stats caching.** Added a bounded LRU `(file_id, content_hash)` cache for local KB files in `packages/core/src/actions/index.ts` (preserving live disk reads for project reference files), fingerprint-cached SQLite aggregates in `GET /api/welcome` via `welcomeStatsCache` (keeping live WAL `db_size_bytes`), and memoized calendar `entityName` lookups per request.
- **MCP `files_describe` & `files_regex_search` optimizations (`apps/mcp`).** Reused `COALESCE(files.content, fts_index.content)` in `files_describe` backlinks probing and added a single-line-safe `buildLinePreFilter` check before `content.split("\n")` in `files_regex_search` (skipping prefiltering for negated classes, whitespace classes, and lookarounds that can span lines).

## 8.2.1 (2026-12-06)

### Fixed

- **Windows CI cross-platform path test (`kxta-core`).** Updated `claude-desktop` path assertions in `packages/core/tests/mcp-install/json-installers.test.ts` to use `path.join` instead of hardcoded POSIX forward slashes so Windows runners pass cleanly.

## 8.2.0 (2026-12-06)

### Added

- **Welcome Screen Context Statistics (`WelcomeBanner` & `/api/welcome`).** Added a 4-card Context Statistics strip showing Context Files (KB, project, and repo counts), Total Context (estimated tokens, raw text bytes across KB and project files, and tag count), Size on Disk (SQLite vault + WAL + FTS5), and clickable Open Actions linking to `/actions`, plus an **Actions & Questions** quick-action button.
- **Expanded 18-agent MCP, hooks & onboarding coverage.** Added automated MCP installers for **Windsurf** (`~/.codeium/windsurf/mcp_config.json`), **Antigravity** (`~/.gemini/config/mcp_config.json`), **Kiro** (`~/.kiro/settings/mcp.json`), **VS Code** (`User/mcp.json` under `servers`), **Zed** (`settings.json` under `context_servers` with JSONC comment/trailing-comma preservation), **OpenCode** (`opencode.json`/`.jsonc` under `mcp`), and **Kilo Code** (`kilo.json`/`.jsonc` under `mcp`); added `.roorules` onboarding & MCP snippet for **Roo Code**; added Linux and Windows Microsoft Store (`%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\`) path detection for **Claude Desktop**; and updated `OnboardModal`, WebUI install snippets, `docs/MCP.md`, and `docs/HOOKS.md`.

### Changed

- **Clean Claude Code vs. Claude Desktop config separation.** Scoped `claude-desktop` (`Claude Desktop (Chat & Cowork)`) strictly to `claude_desktop_config.json` so it never collides with or overwrites `claude-code` entries in `~/.claude/settings.json`; clarified across UI, templates, and docs that `claude-code` covers CLI, IDE extensions, and local sessions in Claude Desktop's **Code** tab.
- **Zero-copy vector search slab & SQLite `node:sqlite` optimizations.** Replaced per-query `Float32Array` buffer copies with a contiguous `VectorSlab` cache (`packages/core/src/retrieval/vectors.ts`, `hybrid.ts`), added an LRU prepared-statement cache (256-entry cap, cleared on DDL/`exec`/`close`), plain-object row normalization, `mmap_size`, and `PRAGMA optimize` on close across `kxta-core` and `kontexta-relay`.
- **Faster Knowledge Graph, Hygiene, WebUI badges & cleaner CLI startup.** Pre-compiled `/api/graph` Pass 1B regexes with substring pre-filtering, symmetric Pass 3A pairs, and skipped TF-IDF fallback when all nodes are embedded; eliminated the N+1 `fts_index` query in `hygiene.ts` via `LEFT JOIN` and pre-tokenized project file paths; replaced frequent WebUI badge polling with debounced, cached WebSocket `badges` push updates (`60s` fallback); and passed `--disable-warning=ExperimentalWarning` in `packages/cli/src/start.ts`.

## 8.1.0 (2026-12-05)

### Added

- **Action Item & Open Question Harvester (`/actions`, API & MCP tools).** Added a cross-vault harvester scanning Markdown/text files (while skipping YAML frontmatter and fenced code blocks) for GFM checkboxes (`- [ ]` / `- [x]`), explicit markers (`TODO:`, `ACTION:`, `NEXT:`, `FIXME:`, `OPEN QUESTION:`, `QUESTION:`, `Q:`, `TBD:`, `DECISION NEEDED:`), and bullets under Open Questions headings, extracting `@owner` mentions, `due:YYYY-MM-DD` dates, priority tags, and section provenance. Added a dedicated `/actions` workspace view with KPI filters, `AppRail` open-count badge, two-way Markdown completion/reopening/answering (`line_hash`-guarded via `updateFile`), Calendar event promotion, dismissals (`023-action-dismissals.sql`), one-click Markdown **Copy Digest**, and three MCP tools (`actions_list`, `actions_resolve`, `actions_dismiss`).
- **Copyable File `#id` badge in `ContentPane`.** Added a clickable `#id` pill in the file viewer header (displaying `gid` in tooltip when present) alongside `#id` filter hints.

### Changed

- **Native-free setup with built-in `node:sqlite`, native `RegExp`, and Node 24 LTS support.** Replaced `better-sqlite3` across `kxta-core` and `kontexta-relay` with Node's built-in `node:sqlite` (`DatabaseSync` adapter with savepoint transactions, row/BLOB normalization, and SQLite error mapping) and replaced native `re2` with JavaScript `RegExp` plus an escape- and character-class-aware ReDoS guard. Updated CLI preflight/doctor diagnostics, `bootstrap` / `bootstrap.ps1`, Dockerfiles, CI workflows (adding Node 22 + Node 24 smoke matrix), and install docs (`npx -y kontexta@latest start`).
- **Viewer-matched PDF export renderer (`kxta-publish` + `apps/web`).** Overhauled `renderMarkdownToPdf` with full Light and Dark (`Blueprint × Ember`) palettes, H1–H6 typography with `H1`/`H2` rules and `pageBreakBefore` orphan protection, GitHub callout cards (`[!NOTE]`–`[!CAUTION]`), bordered language-labeled code cards preserving indentation, clean GFM task-list checkboxes, proportional striped tables, strict URL/local access policies, and client-captured high-DPI Mermaid PNG embedding (`POST /api/files/[id]/export-pdf`).

## 8.0.1 (2026-11-29)

### Fixed

- **Restored visible Light/Dark mode toggle across desktop & mobile headers.** Removed `lg:hidden` from the `TopBar` theme toggle button, disabled implicit `system` theme fallback (`enableSystem={false}` in `ThemeProvider`), and normalized `(resolvedTheme ?? theme)` handling in both `TopBar` and `AppRail`.

### Changed

- **Significantly faster local source dev mode (`next dev`).** Switched the default `apps/web` `dev` script from `next dev --turbopack` to `next dev` (keeping `dev:turbo` available), enabled `experimental.optimizePackageImports` (`lucide-react`, Radix UI, `sonner`), expanded `onDemandEntries` (`10m` / `12` pages), shared `db-init` and hook-staging state across dev route bundles on `globalThis`, added hover/focus `router.prefetch()` on `AppRail` links, and added `apps/web/src/app/loading.tsx`.

## 8.0.0 (2026-11-29)

### Added

- **Persistent desktop `AppRail` navigation & Focus Mode.** Added a slim vertical `AppRail` across Vault (`/`), Knowledge Graph (`/graph`), Calendar (`/calendar`), Knowledge Hygiene (`/hygiene`), Conflict Manager (`/conflicts`), and Brain & Sync (`/brain`), plus Focus Mode (`Ctrl/Cmd+\`) and collapsible `ThreePane` sidebars.
- **Interactive Home Dashboard (`WelcomeBanner`).** Added Quick Actions (`New File`, `Open Graph`, `Open Calendar`, `Knowledge Hygiene`), Vault Pulse status cards, a **Continue Reading** recent-files grid, and direct **Edit Profile** / **Set Up Profile** / **Resolve in Calendar** / **+ Add Event** actions.
- **Split-view Markdown Editor, Formatting Toolbar & History Diff Preview.** Added a formatting toolbar (`H2`, `Bold`, `Italic`, `Code`, `List`, `Checklist`, `Link`, `Table`), `Ctrl/Cmd+S` save shortcut (with concurrent-save guard), live `Split` preview mode, discard confirmation on tab switching, an Outline (TOC) popover with deduplicated heading slugs, tag autocomplete + clickable tag filters, and inline commit **Preview diff** backed by `GET /api/files/[id]/history/diff`.

### Changed

- **Refined Blueprint × Ember visual system & light-mode prose legibility.** Replaced the blanket dark-mode zero-radius override with subtle rounded geometry, softened borders, added semantic prose heading/strong tokens for WCAG AA+ contrast in light mode, unified `.btn-primary` / `.btn-secondary` / `.btn-destructive` / `.input` styles, and constrained prose line length (`max-w-[74ch]`).
- **Streamlined `TopBar`, `FolderTree`, `FileList`, and modals.** Decluttered `TopBar`, preserved authentic filename/tag casing and decoupled chevron expand/select in `FolderTree` with accurate project counts, kept `FileListFilter` visible with hover star/download/delete actions (with confirmation), redesigned `NewFileDialog` (`Note`/`Dictionary` cards), converted `DocsModal` to a grouped left-sidebar layout, added a 3-step progress bar and progressive profile details to `FirstRunWizard`, and tucked advanced network fields on `/login`.
- **Unified specialized pages.** Added `AppRail` and consistent headers across `/graph` (floating glass HUD), `/hygiene` (clickable issue KPI cards), `/calendar`, `/conflicts`, and `/brain` (connection status pill, copyable Share IDs, and themed controls).

## 7.4.3 (2026-11-29)

### Changed

- **SQLite pragmas & throttled request init.** Configured `synchronous = NORMAL`, `cache_size = -32000` (32 MB cache), and `temp_store = MEMORY`; skipped redundant steady-state data-dir re-resolution in `ensureDbInitialized()` and throttled `recordClientConnected()` heartbeats to once per minute.
- **Metadata-only `/api/files` & fast project `/api/folders`.** Added `include_content: false` in `listFiles` returning SQLite-side `content_bytes` and `content_chars` (preserving exact ASCII/multi-byte token estimation without transferring full bodies into JS), added `FOLDER_SCAN_SKIP_DIRS`, and derived registered project folders directly from indexed SQLite paths matching the same skip rules.
- **Two-stage hybrid vector search & route fingerprint caches.** Split `hybridSearch` vector scoring from selective chunk/file hydration, added a 64-entry LRU cache for default ONNX query embeddings, and added short-TTL fingerprint caches for `/api/graph` (20s) and `/api/hygiene` (15s) keyed on files, tags, projects, embeddings, and dismissals.
- **Lighter frontend & Docker runner image.** Consolidated duplicate `/api/conflicts` polling with tab-visibility pausing, throttled WebSocket file-watcher refreshes (`350ms`), lazy-loaded home dialogs (`next/dynamic`, kept mounted after first open) and plain-text export (`unified`/`remark-*`), added 150-row incremental windowing to `FileList`, removed 8 unused `@tiptap/*` packages from `apps/web` and `packages/cli`, and stripped non-Linux `onnxruntime-node` binaries (`darwin`/`win32`) plus browser-only `onnxruntime-web/dist` assets from the Docker runner image.

## 7.4.2 (2026-11-29)

### Added

- **Knowledge Graph richer explicit links & semantic similarity edges (`/api/graph`, `/graph`).** Expanded explicit `link` detection to parse markdown links `[text](path)`, wiki-links `[[title]]`, explicit file ID references (`#id`, `file #id`, `file_id:id`), and inline-backtick repo path mentions (supporting cross-scope KB ↔ project edges in **All vault** view while stripping fenced code blocks and falling back to `files.content` when `fts_index` has no row). Added `kind: "semantic"` edges computed from per-file mean `file_chunks` Float32 embeddings (cosine `>= 0.55`) with an automatic TF-IDF keyword-similarity fallback (`>= 0.22`) for unembedded files, plus a **Semantic** toggle, dotted green edge styling, and a **Semantically Related** section in the node inspector.
- **Knowledge Hygiene active-branch staleness disclaimer & branch detection.** Added `.git/HEAD` branch resolution (`checked_projects`, `project_branch`, and `stale_references_disclaimer`) to `HygieneReport`, documented the active-branch caveat in `admin_overview(mode="hygiene")` and copied agent prompts, and displayed an explicit branch disclaimer banner and branch badges on the **Stale References** tab in `/hygiene`.

## 7.4.1 (2026-11-29)

### Fixed

- **Knowledge Graph force-layout stability & zoom range.** Normalized spring forces by node degree, clamped per-edge forces and per-iteration displacements with simulated-annealing cooling, added finite coordinate guards, and lowered minimum fit/manual zoom to `0.08` so dense graphs (`150` nodes / `1000+` edges) no longer fly off-screen in Force mode.
- **Graph worktree & boilerplate `README` noise.** Added `.worktrees`, `worktrees`, and `vendor` to indexer `SKIP_DIRS` and the file watcher `ignored` filter; excluded worktree paths in `/api/graph`, prioritized Knowledge Base nodes before project files, skipped generic boilerplate titles (such as `README`, `index`, `changelog`) in plain-text backlink probing, capped per-node backlinks, and defaulted `/graph` scope to **KB only**.
- **Knowledge Hygiene strictly scoped to Knowledge Base.** Restricted duplicate and note-vs-dictionary scanning in `analyzeKnowledgeHygiene` to Knowledge Base files (`project_id IS NULL`) and rejected physical project files in `resolveDuplicateFiles` (keeping `project_id` solely to scope stale-reference repo validation).

## 7.4.0 (2026-11-29)

### Added

- **Knowledge Hygiene resolution workflows (`/hygiene`, `/api/hygiene/resolve`, migration `022-hygiene-dismissals.sql`).** Added persisted dismissals (`dismiss` / `undismiss` with a **Dismissed** toggle), auto-suggested replacement paths for moved/renamed project files with 1-click **Replace** / **All (N)** rewriting (preserving `./`, `:line`, `#anchor`, `?query` and skipping fenced code blocks), lossless inline **Edit Line** / **Remove Line** actions, a **Compare & Merge** modal (side-by-side preview, editable merge preview, survivor swap, automatic unique-tag migration), and **Copy Agent Prompt** helpers. Added `include_dismissed` support to MCP `admin_overview(mode="hygiene")`.
- **Redesigned Knowledge Graph (`/graph`, `/api/graph`).** Replaced the fixed-box layout with a pure collision-avoided layout engine supporting **Force**, **Radial** (BFS around focused node), and **Cluster** modes, auto-fit camera framing, cursor-centered wheel zoom, responsive Blueprint grid canvas, curved directional backlink arrows, pill-backed smart labels (`auto` / `all` / `focus`), top-left quick-jump search (`/` + `Enter`), scope/orphan/class-legend filters, **Local 1-hop / 2-hop** neighborhood focus, and a node inspector with inline file content preview.

### Fixed

- **Graph journal filtering before limit.** Excluded journal entries in SQL before `LIMIT 150` in `/api/graph` when journal visibility is off so journal files cannot crowd out KB/project nodes.

## 7.3.0 (2026-11-28)

### Added

- **File ID & GID search.** The webapp search bar (`/api/search` and `SearchDialog`) and file-list filter now recognize numeric IDs (`42`, `#42`, `id:42`, `file:42`, `file_id:42`) and global IDs (`<localId>@<machineId>`, `gid:...`).
- **Command palette search.** `SearchDialog` renders highlighted `title_highlight` and `match_excerpt` snippets, supports inline filters (`tag:`, `kind:`, `is:fav`, `in:journal`), shows recent files, and includes a `>` command mode.
- **Heading-aware chunking & SQLite vector index.** Added migration `021-retrieval-chunks.sql` (`file_chunks` table storing heading paths, line offsets, content hashes, and unit-normalized Float32 embeddings) with incremental chunk syncing across file writes and bounded embedding backfill on reindex.
- **Offline hybrid search & chunk-level context packing.** Combined FTS5 BM25, Float32 vector similarity, and RRF fusion via `hybridSearch` (with lexical heading-chunk selection on BM25 fallback), wired `hybrid` and `chunk_level` options into `bundleSearch` and MCP `files_search`, and surfaced `best_chunk` section matches and `semantic` badges in `/api/search` and `SearchDialog`.
- **Knowledge Hygiene analysis & dashboard (`/hygiene`).** Added `analyzeKnowledgeHygiene` to detect near-duplicate files, note-vs-dictionary overlaps, and stale repo-relative references; exposed it via MCP `admin_overview(mode="hygiene")`, `/api/hygiene` (`GET` report / `POST` embedding backfill), `/hygiene`, `TopBar`, and the command palette.
- **Interactive Knowledge Graph (`/graph`).** Visualizes files connected by backlinks and shared tags with pan, zoom, drag, class/tag filters, and direct **Open in Vault** deep linking.
- **Responsive mobile layout.** Replaced the phone blocker with a 3-tab mobile layout (**Browse** / **Files** / **Read**) and a compact mobile navigation menu in `TopBar`.
- **First-class `AGENTS.md` onboarding.** Added `AGENTS.md` scaffolds for `windsurf`, `opencode`, and `generic` (default in `OnboardModal`), preserved existing content on create-mode re-runs, and checked in a root `AGENTS.md`.

### Changed

- **Off-by-default Journal visibility.** Agent journal files and the `Journal` bucket are hidden from the webapp Knowledge Base tree, default file list, text search, and upload/new-file folder pickers unless toggled on via the **Journal** header button (direct `#id` / `gid` lookup still resolves journal files).

### Fixed

- **Search error classification & filter parsing.** Mapped FTS5 `no such column` and `unterminated string` errors to `FtsQueryError` (HTTP 400 instead of 500), preserved quoted tag filter values (`tag:"my tag"`), and applied journal filtering in SQL before `LIMIT 50`.
- **First-run wizard selection race.** Derived initial agent selection synchronously in `FirstRunWizard` instead of seeding via `useEffect`, preventing fast toggles from being overwritten before applying agent selections.

## 7.2.3 (2026-11-14)

### Fixed

- **Safer file moves.** Strengthened path validation when moving or renaming vault files to keep operations strictly within your workspace.

## 7.2.2 (2026-11-11)

### Removed

- **Smithery publishing.** Removed Smithery package builds, registry workflows, and installation commands following changes in the upstream service.

## 7.2.1 (2026-11-11)

### Fixed

- **Smithery registry compatibility.** Ensured all vault tools (including sync conflict resolution and machine management) are recognized and packaged properly for Smithery installs.
- **File management reliability.** Fixed issues when moving or renaming files inside the knowledge vault across different system configurations.

## 7.2.0 - Inline Knowledge Base storage & containment (2026-11-10)

### Added

- **Inline SQLite storage for Knowledge Base (Level 1 containment).** All Knowledge Base context files (`storage_type = 'local'`) are stored directly inline in the SQLite database (`files.content`), preventing AI coding assistants or external host tools from bypassing the MCP interface (`kxta`) using raw filesystem reads (`cat`, `rg`, `read_file`). External project repository files (`storage_type = 'reference'`) continue to live on disk in their respective repositories.
- **Brotli-compressed file revision tracking.** Full revision history and unified diffing for local Knowledge Base files stored in SQLite via a new `file_revisions` table (`diff_hunk` compressed with Brotli).
- **Startup inline migration.** Existing loose `.md`, `.mmd`, and `.html` files in `<dataDir>/knowledge` are safely migrated into SQLite on database startup and cleaned from disk.
- **Automated raw spool unlinking.** Hook spool files in `<dataDir>/journal/raw/*.jsonl` are automatically cleaned up after distillation (`journal_distill`).

## 7.1.0 - Import / export of contexts (2026-10-31)

### Added

- **`kontexta export <file>` / `kontexta import <file>`.** Back up or move your contexts (Knowledge Base and project files, with tags, favorites and project metadata) as a single JSON archive; a `.gz` suffix compresses it. Export can be filtered with `--project`, `--kb-only`, `--kind` and `--tag`. Import overwrites files that already exist at the same path, supports `--dry-run`, and writes through the normal file pipeline so indexing, git and sync still apply.

## 7.0.0 - Brains: one storage architecture, optional remote (2026-10-30)

Everything Kontexta knows about you is now one thing, your **brain**. It lives on your machine as markdown files and SQLite, and you may connect it to a **remote** that holds a durable copy and syncs your machines. One architecture, no separate "local mode".

### Added

- **Brains and the relay.** `kontexta-relay` (`npx kontexta-relay`, the `kontexta-relay` Docker image, or `docker-compose.relay.yml`) hosts any number of fully separate brains on one server. For each brain it is the durable copy (nothing is ever pruned) and the sync engine between that user's machines. Teammates can share a server; nobody sees another brain.
- **Share ids.** A brain is identified by a Kontexta-generated share id (52 characters, Crockford base32). Creating a brain needs the server's enrollment secret; joining one needs only its share id. The server stores only a peppered hash of it.
- **`kontexta brain`** (`connect`, `status`, `share`, `machines`, `disconnect`, `push`, `pull`, `run`) and a **Brain page** in the web app. `connect` creates or joins a brain; `brain machines remove` revokes a lost machine.
- **End-to-end encryption.** Op payloads are AES-256-GCM envelopes (bound to gid, kind and origin) encrypted on the machine with a key derived from the share id (HKDF-SHA256). The machine sends the relay only a derived routing id, so the relay never sees the share id, the key, or any content, and refuses plaintext payloads. Old ciphertext that fails to authenticate stops the pull instead of being skipped.
- **Journal union merge.** Daily journal files merge as the sorted union of their timestamped entries when two machines write the same day (including two machines that each created the file), so they never produce conflicts.
- **Snapshot bootstrap.** A new or replacement machine pulls the brain's current state instead of replaying its history. A machine that already has content keeps matching files and forks a conflict copy where it differs.
- **Sync loop everywhere.** The web app and the MCP server start the loop at boot (dormant until connected); `kontexta brain run` runs it in the foreground.
- **`admin_overview`** reports a `brain` block (connected, name, remote, pending, skipped).
- **Migrations 016 to 019:** per-record, per-kind-family versions (`gid_versions`), `sync_skipped_ops`, the brain settings and a machine secret.

### Fixed

- **Conflicts converge, and nobody loses an edit.** Each machine sends the version it had seen when it made the edit (captured at enqueue time, per record and kind family), so edits on top of everything pulled are accepted. The losing machine keeps its file and gets a conflict copy of the winner, conflict-flagged deletes are never applied, and every resolution (including keep-server) is pushed.
- **Remote files match by id, never by path.** Two machines creating the same path produce a path conflict instead of swapping content.
- **Tags are full state.** `tag.add` and `tag.remove` became one `tag.set` carrying the file's full tag list, tags set at file creation replicate, and a tag change no longer causes a false content conflict.
- **Ops use global ids.** Tags, favorites, journal metadata, calendar events and links, and project links are resolved by gid; before, they could attach to an unrelated record with the same local id on another machine.
- **A failing remote op no longer blocks sync.** It is recorded in `sync_skipped_ops` and skipped (retried five times first, unless it can never apply). Malformed ops still stop the pull, and a mid-page failure keeps the progress already made.
- **Keep-mine, keep-both and merged use the file's current content,** and conflict diffs are only computed for one conflict at a time and are capped.
- **The watcher never syncs conflict copies,** and files in project repos never sync.

### Security

- **The relay is blind.** It stores ciphertext only (see End-to-end encryption). It still sees record ids, op kinds, origin machine ids, timing and sizes. `POST /brains/join` now takes `route_id` instead of the share id, and `GET /brains/snapshot/index` is gone because the relay can no longer read content hashes.
- **Remote ops cannot write outside the data directory.** Paths travel relative to the data directory and are resolved against each machine's own; folder ops cannot target the data directory itself.
- **The relay authenticates everything per brain.** Every query is scoped to the brain its token belongs to, `POST /ops` rejects ops whose `origin` is not the authenticated machine, and the server refuses to start on the default pepper when bound beyond loopback. The compose file publishes on `127.0.0.1` by default.

### Breaking

- `kontexta endpoint` is removed; use `kontexta brain`. The server package is renamed from `kontexta-storage-server` to `kontexta-relay`, the compose file to `docker-compose.relay.yml`, and its environment variables to `KXTA_RELAY_*`.
- Op payloads changed shape (relative paths, `project_gid`, `entity_gid`, `tag.set`). The server schema changed and its database is not migrated: start a fresh one. Upgrade all machines and the server together.
- Files outside the data directory (project-repo files) are never synced; only the knowledge base is.

### Removed

- **Git remote sync is gone.** The legacy mechanism that pushed/pulled the whole knowledge-base vault to a configured Git remote has been decommissioned. It performed repo-level working-tree merges, which produced merge conflicts inside the SQLite database file, broke fine-grained relationship mapping (tags, calendar entities, journal metadata), required per-remote credentials, and ran a second, competing conflict regime alongside the app's own. Removing it isolates Git strictly to **local** history tracking.
  - **Core:** `syncGlobalVault`, `getGlobalRemote`, `setGlobalRemote`, and the `SyncStage` type (plus their now-dead helpers) are removed from `kxta-core` and no longer exported.
  - **Dashboard:** the Sync popover, the sync status bar, the `useSyncStatus` hook, the sync event bus, and the `broadcastSync` WebSocket event are removed, along with the `/api/git/sync-all`, `/api/git/remote`, and per-project `/api/projects/[id]/sync` routes and the `remote_url` field on projects.
  - **MCP tool removed:** `admin_commit_backup` is no longer registered; calling it returns tool-not-found.

### Retained

- **Local Git history & rollback stay intact.** `commitFile`, `commitDelete`, `getHistory`, `getDiff`, and `restoreVersion` (and the dashboard's history/restore UI built on them) are unchanged — the local Git repo is now used purely for local commit history, point-in-time diffs, and version rollbacks, with no remote attached.

### Notes

- This is a breaking change for anyone who relied on pushing the vault to a Git remote. Multi-device sync is being replaced by a new asynchronous, operation-based local-first storage module (machine identity + global IDs, an operation outbox, short-polling sync against a dedicated storage server, and a Conflict Manager). See the storage-module plan for details.

## 6.1.2 - Skill-bridge rules carry the workflow rules and their own refresh command (2026-10-14)

### Changed

- **Rules version 3.3.0.** Existing rules blocks are reported as outdated; refresh them with `admin_onboard_agent`, or `kxta.py rules --write` for skill-bridge blocks.
- **The skill-bridge block now includes the core workflow rules.** `kxta.py rules --write` adds the session-start greeting, KB-write, search-before-read, Hands-timing and journal rules (adapted for the bridge) and links to `KONTEXTA.md`, so agents on the bridge follow the same workflow as native MCP agents instead of only seeing a tool list.
- **Refresh nudges quote the right command.** The block records the command that wrote it (`<!-- kontexta:refresh ... -->`), and the session context and `projects_register` quote it instead of a fixed user-wide `python3` path. Project installs (`--project`) and Windows (`python`) now get a command that works. `checkAgentRulesStatus` reports it as `refreshCommand`; older blocks fall back to the previous default.
- Project installs record the script path relative to the project root, so a committed block works for everyone on the team.

## 6.1.1 - Agent skill for clients that block MCP (2026-10-14)

### Added

- **`skills/kontexta` agent skill.** A dependency-free Python bridge (`kxta.py`) that exposes every kxta tool through the agent's shell, for managed installs where user-added MCP servers are blocked. One background daemon per project keeps the server alive between calls and listens on a loopback TCP port guarded by a per-daemon token, so it runs on macOS, Linux and Windows.
- **`kontexta skill install [--project] [--force]`.** Installs the skill into `~/.claude/skills` (or `.claude/skills` with `--project`). The skill ships inside the published `kontexta` package. Unknown flags are rejected, and `--force` copies to a staging folder first so a failed copy cannot remove a working install.
- **`kxta.py rules [--write [file]]`.** Writes a light, versioned block (bridge-prefix line plus the tool list) into `CLAUDE.md`. It uses the same `kontexta:rules` marker as the server's block, so it is replaced in place on re-run and never duplicated.

### Changed

- **Rules-version nudges understand the skill block.** A skill-bridge block that predates the current `rulesVersion` is reported as outdated like any other, but the session context and `projects_register` now tell you to re-run `kxta.py rules --write` instead of `admin_onboard_agent`. `checkAgentRulesStatus` reports a `flavor` field for these blocks.

## 6.1.0 - Journal topic-shift detection and event triage (2026-10-05)

### Added

- **Topic-shift detection in journals.** A typed prompt that is semantically far from the previous two prompts in the same session now starts a new task, so one long session no longer becomes one giant journal entry. It uses a small on-device sentence-embedding model (`all-MiniLM-L6-v2`, int8), bundled in `kontexta-reranker-model` 1.1.0, with no network call. The last prompts per session are remembered between distill runs, so a shift on a batch boundary is still caught. Measured on 109 hand-labelled prompt pairs from real journals: precision 0.63, recall 0.77, cross-validated F1 about 0.7 (the keyword rules it replaces scored 0.23). Tune sensitivity with `journal.distillation.decision_engine.pivot_threshold` (default 0.16; lower splits less).
- **Event triage by what a command does.** Shell commands are graded 0 to 4 from their parsed structure (read-only, changes files, commit or push, release or deploy), ignoring heredoc bodies, quoted strings and PR text. Read-only commands are listed as one `read-only, not listed` line in journal entries instead of one line each (44% of shell events in a real journal).
- **The `decision_engine` switches now work.** `enabled`, `event_triage`, `topic_pivot_detection` and `task_categorization` under `journal.distillation.decision_engine` were declared in 6.0.0 but never read. They are read from `kontexta.json` now.

### Changed

- **Removed the keyword-based pivot detector and text-matching triage grader added in 6.0.0.** Neither was connected to the distiller. On real journals the grader marked 11% of events "high signal", mostly wrongly, because it matched words inside heredocs and PR bodies.
- `kontexta-reranker-model` 1.1.0 carries both models; a workflow now verifies the pinned weights on CI whenever the package changes.

### Notes

- The 6.0.0 notes were corrected: topic-shift detection was not active in 6.0.0 (it arrives here), and the search sufficiency verdict is a placeholder.
- Pivots are detected between typed prompts, so a session of pure tool calls is never split. The model is English-trained, and the threshold was tuned on one user's journals.
- Task categories remain keyword-based.

## 6.0.0 — Smart Search & Journal Improvements (2026-10-05)

### Added

- **Smarter search ranking:** Search matches are now automatically re-ordered using a built-in local AI model to surface the most relevant notes and documents first.
- **Sufficiency verdict (placeholder):** `files_search` with `include_bodies` now returns a `sufficiency` field. The verdict is not model-based yet and always reports satisfied.

- **Reranker model bundled:** the search reranker weights now ship in the `kontexta-reranker-model` npm package (a dependency of `kontexta` and `kontexta-mcp`) and in the Docker image, so nothing is downloaded from Hugging Face at runtime. Previously a corporate proxy blocking the HF CDN silently disabled reranking on every search.

### Changed

- **Compact agent rules stub and `KONTEXTA.md` reference:** the block injected into `CLAUDE.md` / `GEMINI.md` / `AGENTS.md` / `.cursor` / `.clinerules` is now a ~37-line stub that links to `KONTEXTA.md`, written at the project root with the full rules, tool routing matrix, KI workflow and content classes. Per-turn token cost drops from about 190 lines to 37. (Ported from the unreleased 5.2.1, which a force-push had dropped.)
- **Strict KB folder structure in the rules:** agents are told to use `html/`, `mermaid/`, `journal/`, `knowledge/dictionary/` and `knowledge/notes/`, and never to write context artifacts into the project repo.
- **`admin_get_profile` in the core constraints** of the stub, for reading the user's role, preferences and goals.
- **Task categories in journals:** Distilled journal tasks now carry a category (debugging, refactoring, infra, feature work, research, docs), assigned by keyword matching.

### Fixed

- **`system1.cache_dir` ignored:** the configured model cache folder was resolved against the working directory in the wrong order.
- **Topic-pivot detection:** confidence is no longer inverted when the model says "no pivot"; domain keywords match on word boundaries (so "decision" no longer counts as CI); project filtering matches whole path segments and handles Windows paths.
- **Event triage:** read-only commands like `cat build.log` are graded as noise.
- **Decision engine:** the timeout timer is cleared after each call; sufficiency checks no longer send the excerpts twice.
- **Model cache:** falls back to `os.homedir()` when `HOME` is unset.
- **Docker image and web bundle ship `rules-reference.md`:** without it `KONTEXTA.md` would silently never be written inside the container.
- **Search results too large for agents:** `files_search` with `include_bodies` now defaults to a 12,000-token budget (was 50,000), which fit under typical MCP client output limits. The agent rules now tell agents to search without bodies first and read the top hit.
- **Protected root folders:** Fixed an issue where top-level knowledge base folders could be accidentally deleted from the web dashboard.

### Breaking

- **MCP tool names renamed from dot-notation to underscore-notation.** All 58 tools now use `_` instead of `.` (e.g. `files.search` → `files_search`, `calendar.events.list` → `calendar_events_list`). Dotted names are gone from the server; calling one returns tool-not-found. Rationale: many agent clients and LLM function-calling APIs reject `.` in tool names.
- **Journal pattern classifiers** keep dotted (5.0.0-5.x) and pre-5.0.0 names in `packages/core/src/journal/patterns/tool-classes.ts` so historical journal entries still classify.
- **`rulesVersion` 3.1.0 → 3.2.0:** existing projects re-onboard via `admin_onboard_agent` so the agent rules block (CLAUDE.md / AGENTS.md / GEMINI.md / .clinerules) is rewritten with the new names.

## 5.2.0 — MCP installer, Antigravity & Hermes hooks, journals in the KB (2026-09-30)

### Added

- **MCP installer:** `kontexta connect` and a Connect MCP control (Agents tab, first-run wizard) register the `kxta` server in Claude Code, Claude Desktop, Cursor, Gemini, Cline, Continue, Hermes, Codex and Copilot CLI, with an optional tool-approval level (`safe` / `all`) where the agent supports a config allowlist.
- **Hooks for Antigravity and Hermes.**
- **Repo-write guard:** kxta tools no longer create, edit or move files in a project repo.

### Changed

- Journal task files are indexed in the knowledge base instead of under a project.

### Fixed

- Codex shell commands were never captured (matcher and adapter); Copilot hooks now write the documented `bash`/`powershell` keys.
- Profile no longer duplicates `# Profile` on save; saving no longer leaves the editor "unsaved"; the discard prompt is an in-app dialog.
- Git sync popup is no longer hidden behind the breadcrumb bar.

## 5.1.3 — Hands & Journal config 404 fix, responsive top bar, generic profiles (2026-09-30)

### Fixed

- **Hands Tools & Journal Config 404 for diskless/unregistered projects**: Handled `path: null` gracefully in `/api/projects/[id]/hands-config` and `/api/projects/[id]/journal-config` so projects like "Default (unregistered work)" do not error with HTTP 404. Filtered project pickers to disk-backed projects and reset stale errors on switch.
- **Top bar search overlap on small viewports**: Made header responsive with `overflow-hidden`, collapsible search bar on mobile screens, and scaled action buttons.
- **Generic profile placeholders**: Replaced personal/private domain examples with generic software engineering placeholders across profile editor, git wizard, and first-run wizard.
- **Git Sync PAT & Auth hints**: Added visual format guidance and token security clarification for Git remote configuration in the sync popover.

## 5.1.2 — First-run wizard streamline & onboarding fixes (2026-09-30)

### Changed

- **Streamline first-run wizard:** The first-run wizard now completes at Step 3 ("Set Up Your Profile") with a "Finish & Launch" button. Step 4 ("Onboard an Agent") was removed from the initial setup flow since projects have not yet been registered during fresh install; onboarding is performed per-project later (e.g. via `admin.onboard_agent` or in project settings).

### Fixed

- **Knowledge Base onboarding in `/api/projects/onboard`:** When `project_id` is omitted or null (Knowledge Base mode), the endpoint now scaffolds agent context rules (e.g. `ANTIGRAVITY.md`, `GEMINI.md`) into the Knowledge Base root directory (`join(DATA_DIR, "knowledge")`) instead of rejecting the request.
- **Wizard error display:** Added explicit JSON error extraction on onboard requests to surface actual server errors.

## 5.1.1 — Profile save fix (2026-09-29)

### Fixed

- **"Failed to save profile" in the first-run wizard.** The wizard's profile step (step 3) only collected six fields but the `PUT /api/profile` endpoint introduced in 4.6.0 required all eight — silently rejecting the request with a `400` that surfaced as the generic error string. The two missing fields (`sessionCodingStyle`, `teamMembersAndRoles`) are now present in the wizard form, and the error banner now shows the actual server error message rather than always displaying the fallback string.
- **`PUT /api/profile` accepts partial `sections` payloads.** When a client sends only a subset of profile fields, the endpoint now merges the provided values with the existing saved profile instead of rejecting the request. This preserves data that the caller did not intend to touch and makes partial updates safe to issue from any surface. A `sections` object is also now included in both the `GET` and `PUT` responses so clients can read back parsed field values without needing to re-parse the raw markdown.
- **`parseProfileSections` added to `kxta-core`.** New exported utility (`parseProfileSections(content: string): ProfileSections`) parses a profile markdown document back into a typed `ProfileSections` record. Used internally by the API and available to any future surface that needs structured field access.

## 5.1.0 — Agent hooks

- Hooks capture your prompts, agent replies and shell commands into the journal for Claude Code, Gemini CLI, Codex CLI, Copilot CLI, Cursor, Windsurf, Cline and OpenCode (`docs/HOOKS.md`). All agents start disabled (new `agents` table, migration 010); enabling one installs its hooks.
- `kontexta hooks …` CLI, a first-run wizard and Configure → AGENTS tab in the dashboard, and `admin.onboard_agent({hooks: true})`. Still 58 tools.
- Journal entries keep notes, commits, conversation and shell commands instead of "No file activity" stubs; later distill runs stay in the same task, and branchless work is filed as `task-<HHMM>-<topic>` (UTC) instead of `task-orphan`.
- `rulesVersion` 3.0.0 → 3.1.0: existing projects re-onboard via `admin.onboard_agent`.
- The old dark theme is removed; Blueprint is now Dark.
- Onboarding an agent from the dashboard now clears the "agent rules outdated" alert without a page refresh.

## 5.0.0 — MCP tool surface consolidation (breaking)

Glama flagged the 71-tool surface as too large for agents to navigate reliably. This release collapses 13 tools into their siblings via mode/kind/union parameters — no aliases, no backward compatibility. Existing agent context files re-onboard automatically on next `admin.onboard_agent` call (triggered by the `rulesVersion` bump to 3.0.0).

### Breaking

- **Tool count 71 → 58 (13 removed).** Every removed name is gone from the server; calling it returns tool-not-found.
- **Read family unified.** `files.read_many`, `files.read_by_path`, `files.read_section`, `files.read_lines` are gone. `files.read` now accepts `id` (single), `path` (by absolute path), `ids` (batch, ≤200), and the partial-read modifiers `section` / `lines` (mutually exclusive, require a single-file identifier). `files.read_outline` is unchanged — its headings-only shape didn't fit the merge.
- **Bulk file ops folded into their singular siblings.** `files.create_many` → `files.create({ files: [...] })` (single-element array = one-file case, same per-item error isolation as before). `files.delete_many` → `files.delete({ ids: [...] })`.
- **Section edits folded into `files.update`.** `files.update_section` is gone; pass `section` to `files.update` for a surgical single-heading rewrite, omit it for full-body replacement.
- **Search variants folded into `files.search`.** `files.bundle_search` is gone; pass `include_bodies: true` (plus optional `format` / `max_tokens`) to `files.search` for the same token-budgeted prompt-ready bundle. `files.grep` is gone; pass `file_id` to `files.regex_search` to scope to one known file instead of scanning the whole vault.
- **Journal write tools merged into `journal.write`.** `journal.append`, `journal.note`, and `journal.intent` are gone. Call `journal.write({ kind: "append" | "note" | "intent", ... })` — required fields depend on `kind` (`text` for append/note, `summary` for intent).
- **Hands schema folded into `hands.list`.** `hands.describe_schema` is gone; pass `schema: true` to `hands.list` for the `kontexta.json` authoring reference instead of the registered-hands enumeration.
- **Discovery snapshots merged into `admin.overview`.** `admin.stats` and `admin.whats_new` are gone; call `admin.overview({ mode: "stats" | "whats_new", ... })`. `mode: "whats_new"` requires `since`.
- **Journal pattern classifiers and Smithery annotations updated** for every new/removed tool name; legacy 4.7.x names stay in `packages/core/src/journal/patterns/tool-classes.ts`'s legacy blocks so historical journal entries still classify correctly.
- **Rules-block routing matrix, `apps/mcp/README.md`, `docs/MCP.md`, and `README.md` rewritten** to reference only the current 58-tool surface — no stale tool names in agent-facing docs.

## 4.7.2 — Bugfix follow-up to the dot-notation rename

### Fixed

- **Smithery classifier correctness.** Replaced the string-heuristic `classifyAnnotations` in `scripts/build-smithery-bundle.mjs` with explicit per-tool sets. Previous heuristics mislabelled `tags.search` as read-only (it is a bulk-tag mutation) and left `files.restore` without `destructiveHint`; `files.bundle_search`, `admin.refresh_session_context`, `projects.map`, and `journal.status` were silently missed. Unknown tools now throw at build time so future additions can't ship mis-annotated.
- **Legacy tool references in MCP descriptions.** Rewrote 14 backtick refs in `apps/mcp/src/index.ts` and `apps/mcp/src/calendar-tools.ts` that still pointed at pre-4.7.1 names (`read_section`, `get_history`, `tag_search_results`, `calendar_link_entities`, etc.). Agents reading those descriptions would have been directed at tools that no longer exist.
- **Journal pattern classifiers.** Extracted a single source of truth (`packages/core/src/journal/patterns/tool-classes.ts`) for read-only and write tool names covering every dotted namespace plus legacy aliases. `read-only-investigation`, `exploration`, and `strict-mode` now share it — previously `exploration` only recognised `files.*` writes, and `read-only-investigation` missed most `admin.*`, `tags.*`, `calendar.*`, and `hands.*` reads.
- **PostToolUse hook matcher.** The generated hook regex referenced `mcp__kontexta__admin.commit_backup|mcp__kontexta__files.move` plus dead legacy fallbacks (`commit_backup`, `move_file`) that no longer exist as tools. Rewrote to `mcp__kontexta__admin[._]commit_backup|mcp__kontexta__files[._]move` so it fires regardless of how Claude Code renders dotted MCP tool names, and dropped the dead fallbacks. `rulesVersion` bumped to 2.6.1 so the new snippet re-injects on next `admin.onboard_agent` call.
- **Documented tool counts.** `README.md` (66→71), `apps/mcp/README.md` (53→71), and `docs/MCP.md` (49→71) now agree with CHANGELOG and the actual registered surface.
- **Repository hygiene.** Untracked `kontexta-1.2.3.mcpb` and `test-bundle.mcpb` — the `*.mcpb` gitignore rule added in 4.6.1 was being contradicted by two committed bundle blobs, one of which advertised a nonexistent v1.2.3.
- **Smithery publish script.** `scripts/publish-kontexta-smithery.sh` now resolves `ROOT_DIR` from the script location (via `${BASH_SOURCE[0]}`) instead of the caller's `pwd`, so it works regardless of where it's invoked from.

## 4.7.1 — Hierarchical dot-notation MCP tools and 100% parameter descriptions

### Changed

- **Hierarchical dot-notation for all MCP tools.** All 71 tools now form a clean, navigable tree using dot-notation namespacing (`files.*`, `tags.*`, `folders.*`, `projects.*`, `journal.*`, `calendar.*`, `hands.*`, `resources.*`, `admin.*`). This eliminates flat-list clutter and aligns with MCP design guidelines and Smithery Capability Quality standards.
- **Rules block routing matrix.** Updated `rules-block.md` and agent context rules (`.clinerules`, `CLAUDE.md`, `AGENTS.md`) with the new dot-notation hierarchy.
- **Web UI & documentation alignment.** Updated the Web UI tool categories, API endpoints, configure docs, and test fixtures to reflect dot-notation names.

### Fixed

- **Complete parameter descriptions.** Added all missing parameter descriptions across tools (including `files.regex_search.case_insensitive`, `calendar.*`, and `journal.*`), reaching 71/71 (100%) parameter descriptions for full quality score coverage.
- **Smithery bundle annotations.** Enhanced `classifyAnnotations` to classify `readOnlyHint` and `destructiveHint` across dot-notation tool names.
- **Clean shebang compilation.** Stripped UTF-8 BOM characters from TypeScript/ESM sources to prevent `tsup`/`esbuild` shebang syntax errors during CI builds.
- **Strict-mode and pattern detectors.** Updated journal strict-mode blocking and heuristics (`read-only-investigation`, `exploration`, `refactor`, `tagging-pass`) to recognize dot-notation tool calls while retaining legacy aliases for backward compatibility.

## 4.6.1 — Smithery registry badge and client install

### Added

- **Smithery registry badge.** Kontexta is now listed on [Smithery](https://smithery.ai/servers/safiyu/kontexta) with badge and client installation reference in the README.

## 4.6.0 — Your agent starts every session already knowing you

This release turns Kontexta into a workspace the agent walks into fully briefed. Your profile, your calendar, your rules, your team — surfaced once at session start, honored throughout, and mirrored in the dashboard so you and the agent see the same picture.

### The agent shows up prepared

- **A one-shot briefing at session start.** Every time you open an AI client, Kontexta hands it a summary: today's date, your profile, the next week's calendar, any conflicts, and a nudge if your profile is out of date. You don't have to remind it who you are or what you're working on.
- **A profile that captures the parts that don't fit in code.** The user profile now has eight sections instead of six — the two new ones are **Session coding style** (your hard rules: comment style, git etiquette, review gates) and **Team members and roles** (so the agent names people correctly in summaries). Existing profiles auto-gain the new sections, empty and ready to fill.
- **Ask for a refresh anytime.** A new `refresh_session_context` tool re-reads your profile and re-checks the calendar mid-session — for when you've just edited your notes and want the agent to catch up.

### A dashboard you can live in

- **A daily briefing on the home screen.** Open Kontexta with no file selected and you land on a greeting card: "Good morning, Safiyu" with the date, upcoming events, any conflicts front and center, and a profile nudge if things are stale.
- **A real profile page.** Click `profile.md` and you get a structured editor with per-section fields, a completeness meter, and a hero avatar showing your name and role — instead of a raw markdown blob. Raw-mode toggle for power users.
- **"Referenced by" on every note.** When you open a note, a panel at the bottom shows every other file that mentions it, with a preview snippet and click-to-jump. Discovery without a search bar.
- **Tag browser in the sidebar.** All your tags with file counts, sorted by count, searchable. Click one to filter the file list.
- **A calmer folder tree.** The four knowledge buckets (Journal, Knowledge, Mermaid, HTML) always show at the top with their own icons — even empty. Hover a bucket for a `+` button that adds a subfolder inside it.
- **Blueprint theme is the new default** for fresh installs. Existing users keep whatever theme they picked.

### Dictionary vs notes: search knows what to trust

- **Every file has a content class now.** Two values you actively pick: `dictionary` (authoritative source-of-truth — mappings, glossaries, runbooks, PR templates, architecture docs) and `note` (informational snapshot — meeting notes, sprint reviews, PR review findings, post-mortems, working thoughts). Two more assigned automatically: `journal` for time-log entries and `project` for files that live in a registered project's repo.
- **Search prefers dictionary.** When you or the agent search the KB, any file classified as `dictionary` sorts above everything else for the same query. Ambiguous look-ups now default to the authoritative answer instead of getting drowned by 20 sprint reviews that happened to mention the same term.
- **Agents must declare intent on every KB write.** `create_file` / `create_files` require `kind: "dictionary" | "note"` — no silent default. The routing takes care of the folder: `dictionary` files land under `knowledge/dictionary/`, notes under `knowledge/notes/`. Clipped URLs auto-classify as dictionary.
- **Switch a file's class from the header.** Open a KB file and there's a `Dictionary | Note` pill in the content-pane header. Click the inactive side to move the file to the mirrored path in the other tree — subfolder preserved.
- **A `kind` filter on every read tool.** `search`, `list_files`, `find_related`, `bundle_search`, and `regex_search` all take an optional `kind` to narrow to a single class when you want only authoritative results or only working notes.
- **Per-class icons in the tree and file list.** Distinct glyphs for dictionary, note, journal, and project so you see the shape of your KB at a glance.

### A knowledge base with a shape

- **The knowledge base now has a predictable layout.** Everything you save lives under one of four folders — `journal/`, `knowledge/`, `mermaid/`, or `html/` — plus a single `profile.md` at the root. Each folder holds one kind of file (markdown, mermaid, HTML) so the agent and the dashboard always know what to do with what's there. Media for HTML reports goes in `html/resources/`.
- **`knowledge/dictionary/` and `knowledge/notes/` scaffold on install** so the class distinction is visible in the tree from day one, matching how `journal/` appears once populated.
- **Bring your existing vault along.** A migration script (`scripts/migrate-kb-layout.mjs`) surveys an existing knowledge base, shows you what would move where in a dry run, and applies the changes on demand. Files that are already indexed move safely (paths and search index stay in sync).
- **Existing off-spec files still work.** They stay readable, editable, and deletable — you can migrate on your own schedule. Only new writes need to follow the layout.

### Smaller polish, big daily wins

- **Uploading media just works.** Drop a `.png` or `.pdf` into `html/resources/` from the upload dialog — no more `unsupported extension` rejections.
- **The upload dialog on a fresh install** gives you a text input with bucket suggestions when no subfolders exist yet, instead of a locked dropdown.
- **In-place rename inside legacy folders** stays allowed, so you can tidy up without being forced to move everything at once.
- **Profile edits are safer.** The editor no longer wipes what you're typing if something refreshes in the background.
- **Cleaner error messages.** Layout mistakes on file moves surface as clear "wrong destination" errors instead of generic server crashes.
- **`DELETE /api/folders` refuses to wipe a whole bucket by name** — a stray `?name=journal` used to erase every journal entry. Not anymore.

### Fixed

- Duplicate uploads on Windows could silently overwrite each other in certain folders — folder matching now works on both slash conventions.
- The MCP `list_folders` response now uses the same path shape as the dashboard's folders API, so tools keying off folder names see one consistent value.

### Breaking

- **New writes must fit the layout.** Uploads, `create_file`, `create_files`, `create_folder`, and `move_file` all reject destinations outside the four-bucket structure. If your scripts write to `<dataDir>/knowledge/` directly, pick one of `journal`, `knowledge`, `mermaid`, or `html`.

## 4.5.2 — Default port moved to 23002

### Changed

- **Default dashboard port is now 23002** (was 3000) across `kontexta start`, `pnpm dev`, and Docker, to avoid collisions. `PORT` / `HOST_PORT` overrides still win.

## 4.5.1 — Hermes Agent in the Configure section

### Added

- **Hermes Agent client in the dashboard's Configure section.** Pick "Hermes Agent" to get a ready-to-paste `mcp_servers` YAML block for `~/.hermes/config.yaml`.

## 4.5.0 — HTML reports in the knowledge base

### Added

- **HTML reports as first-class KB entries.** Save an analysis as HTML with linked images, view it in the dashboard (sandboxed), and export it as PDF or PNG. A new `reports/` folder holds the reports themselves; a shared `reports/resources/` folder holds their images (served at `/api/reports/resources/<name>`).
- **New MCP tools:** `create_file` / `update_file` accept `format="html"`; `add_report_resource`, `list_report_resources`, `delete_report_resource` manage the shared resource pool; `export_report` returns a download URL (or inline bytes) for PDF/PNG.
- **Published pages appear in the knowledge base.** After each publish, generated `index.html` / `llms.txt` are indexed under `publish/` and browsable through the normal file list. They're read-only in the UI (regenerated on the next publish).

### Changed

- **PDF export for HTML reports uses headless Chromium.** Real CSS layout, real images, real fonts. Chromium is downloaded lazily on first export into `~/.cache/kontexta/chromium/`, so `npx kontexta start` install time is unchanged. `kontexta doctor` reports whether it's installed.

## 4.4.2 — PDF export renders arrows, check marks, and code

### Fixed

- **PDF export no longer drops characters like `→`, `←`, `↑`, `↓`, `⇒`, `✓`, and `✗`.** pdfmake's bundled Roboto TTFs omit those glyphs, so they silently rendered as blank space in exported PDFs. Switched the PDF renderer to DejaVu Sans (full BMP coverage — arrows, math, checkmarks, extended Latin/Greek/Cyrillic).
- **Fenced code blocks in exported PDFs are now monospaced.** They previously inherited the proportional document font, so indented lines and aligned characters didn't line up. Code and `<pre>` blocks now use DejaVu Sans Mono.

## 4.4.1 — Clickjacking-safe dashboard

### Fixed

- **Dashboard responses now set `X-Frame-Options: DENY` and `frame-ancestors 'none'`**, plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. Prevents a hostile site the user visits in the same browser from iframing `http://localhost:<port>` and clickjacking into destructive dashboard actions.

## 4.4.0 — Update in one command, and know when you should

### Added

- **`./update` and `update.ps1`** for source/manual installs: safety-checks a clean working tree, fast-forward pulls, re-runs bootstrap, and rebuilds the whole workspace in one step.
- **New-version notice in the dashboard.** The status bar checks the npm registry for the latest `kontexta` release and shows an "update available" link (opens Configure) when you're behind — works regardless of install method, since the comparison is always against the published package version.
- **Configure's manual-install entrypoint is now detection-based**, not guessed: `./bootstrap` writes a flag with the real `apps/mcp/dist/index.js` path, so the Source-build snippet always points at your actual checkout instead of a frozen build-output copy. Shows a clear message when no bootstrapped checkout is found.
- **Configure's npm snippet detects a local `kontexta` CLI install** (from `npx kontexta start`) and prefers `npx kontexta mcp` — the same server, already fetched — falling back to the standalone `kontexta-mcp` package otherwise. Either way, the alternative is noted.

## 4.3.2 — Config snippets know how you were installed

### Fixed

- **Client config snippets from an npx-installed dashboard now use `npx`.** The dashboard previously mis-detected a `npx kontexta start` install as a source build and pointed MCP client configs at a file inside the npx cache — a path that breaks whenever npx evicts it. The CLI now tells the dashboard how it was installed, so `/docs` emits the durable `npx -y kontexta-mcp` config instead.

## 4.3.1 — One command, and Kontexta is running

Installing Kontexta no longer requires Docker, pnpm, or a build step. If you have Node 22, you have Kontexta.

### Added

- **`npx kontexta start` — the new one-click install.** One cross-platform command boots the full dashboard and MCP server, picks a free port, and opens your browser. First-run setup (master password, data location, projects) happens in the browser. Also ships `kontexta mcp` (stdio MCP server for your AI client config) and `kontexta doctor` (environment diagnostics: Node version, data directory, native-module health).
- **Contributor bootstrap in one step.** `./bootstrap` (macOS/Linux) and `bootstrap.ps1` (Windows) check your Node version, activate the pinned pnpm via corepack, probe for a C/C++ toolchain, install dependencies, and build the core — then tell you exactly what to run next.
- **Per-OS CI smoke tests.** Every change to the CLI is verified on Ubuntu, macOS, and Windows: the published tarball is installed fresh, the dashboard boots and passes its health check, and the MCP server completes a real handshake — all without a compiler on the machine.
- **Optional shared vault for Docker.** The compose file now documents a same-path mount so the container can share the exact vault used by `npx kontexta` and local dev — with a clear warning about never running both against it at once.

### Changed

- **README and install docs lead with `npx kontexta start`.** Docker remains a first-class alternative; the source build is now framed as the contributor path (`./bootstrap && pnpm dev`).
- **Installing via npm no longer requires pnpm on your machine.** `apps/mcp` dropped its `postinstall: pnpm rebuild re2` hook; native modules load from prebuilt binaries matched to your OS and Node version.

### Fixed

- **`npm install kontexta-mcp` works again.** The published package carried an unresolvable internal `workspace:*` dependency, so installing it outside the monorepo failed with `EUNSUPPORTEDPROTOCOL`. The internal core is now compiled into the published build and its runtime dependencies are declared properly — verified end-to-end by CI on every release.
- **One vault everywhere, including Windows.** The new CLI now resolves the default data directory identically to the server core on every platform (`%APPDATA%\kontexta` on Windows), so `npx kontexta start` and `npx kontexta-mcp` always read and write the same vault.

## 4.2.0 — Export any file as Markdown, Text, or PDF

You can now save any file straight from the viewer, in whatever format suits you.

### Added

- **Export button in the file viewer.** Open any file and download it as a plain Markdown file, a clean plain-text file (no `#`, `**`, or other markdown symbols cluttering it up — code snippets and tables are kept intact), or a ready-to-share PDF, all with one click.

### Improved

- **Every action now tells you what happened.** Creating, deleting, saving, syncing, and publishing all show a clear confirmation or error message on screen — no more silent failures, and no more jarring browser pop-ups for confirmations.
- **Dialogs and menus across the app are more consistent and keyboard-friendly.** Escape closes them, clicking outside dismisses them, the same way everywhere.
- **The calendar page has a close button** and its toolbar no longer crowds or overlaps when the Conflicts panel is open.
- **Light mode is easier on the eyes.** Fixed several spots — the file browser, search results, and calendar event colors — where text could become hard to read against the light background.

### Fixed

- **A startup warning about a missing search component** that showed up in some setups. It's now installed correctly every time, automatically.
- **Clicking a scheduling conflict in the calendar now actually jumps you to it**, in Month and Week view, not just Agenda view.
- **The calendar's conflict-buffer setting now always shows the value you actually saved**, instead of a stale default.
- **The file search box could disappear while still filtering**, making a folder look empty for no obvious reason. Fixed.
- **A failed "New file" or "New folder" no longer discards what you typed.** You can fix the problem and try again without retyping.
- **Fixed a brief flash of the wrong layout** on tablets and phones right after the page loads.
- **Fixed dialogs and menus occasionally flashing in the wrong spot** before settling into place.

## 4.1.0 — Journal notes now write themselves, everywhere

Kontexta's journal turns your day-to-day work into readable notes automatically — but until now, only for projects it already knew about. Work done anywhere else (your home folder, a quick script, a repo you hadn't registered yet) just piled up as raw activity, waiting.

### Added

- **Journal notes now generate everywhere, automatically.** A background process periodically turns accumulated activity into readable notes for every project it sees — including folders you haven't formally registered yet. That work lands in a shared "unregistered work" bucket so nothing is lost while you decide whether to register the project properly.
- **Register a project later without losing its history.** If you eventually register a project that already has notes sitting in the shared bucket, Kontexta links your existing notes to the new project instead of starting over.
- **Fewer unnecessary reminders.** Kontexta now only nudges you to catch up the journal when there's a meaningful backlog, not after every single action.

### Fixed

- **Some journal activity from unregistered folders was silently never turned into notes.** It just accumulated forever without anyone noticing. It's now caught and processed automatically.
- **A rare timing gap could permanently skip a few journal entries** written right as notes were being generated for that same project. Fixed.

## 4.0.0 — Calendar: schedule anything, catch conflicts automatically

A brand new module for scheduling and tracking events across whatever you manage — servers, delivery vehicles, store locations, equipment, rooms, anything you name. Works both through chat and as a full visual calendar in the dashboard.

### Added

- **Calendar module.** Add "entities" for anything you want to schedule against — a server, a vehicle, a location, a piece of equipment — draw dependency links between them, and log one-off events like downtime, maintenance, deliveries, or shifts.
- **Automatic conflict detection.** Kontexta flags overlapping events on the same entity, overlapping events on linked entities, and events scheduled too close together — with a configurable minimum buffer — so scheduling clashes get caught before they happen.
- **A full Calendar page in the dashboard.** Month, week, and agenda views in the same look and feel as the rest of the app. Add and edit events with a click, manage your entities and their dependencies, and see conflicts highlighted as you plan.
- **Export to your everyday calendar.** Download any date range as a standard calendar file to import into Outlook, Google Calendar, or Apple Calendar.
- **New chat tools for calendar management,** so an agent can add an event straight from a pasted email, check what's scheduled this week, or flag conflicts — no need to open the dashboard.

### Updated

- Agent rules guidance refreshed to cover the new calendar tools — re-run the onboarding step on your projects to pick it up.

## 3.3.0 — Publish theme expansion & journal auto-slug

### Added

- **Six new publish themes.** Choose from `flat`, `terminal`, `paper`, `solarized`, `brutalist`, and `ocean` in addition to the original three, each with a live preview in the publish dialog.
- **Custom tagline for published sites.** Add an optional subtitle under your site's hero title.
- **Option to hide the hero section** when publishing a site, if you'd rather start straight with content.
- **"Last built" indicator.** The publish dialog now shows how long ago your site was generated and how big it is.
- **Smarter project detection in the journal.** Kontexta now figures out which project you're working in automatically in more cases, instead of falling back to a generic bucket.

### Changed

- **Faster first-time setup.** Installing dependencies now compiles the database driver automatically, so there's no separate rebuild step after cloning the repo.

## 3.2.2

### Fixed

- **MCP server could crash on startup in some environments.** A missing dependency caused failures on certain CI/CD and other strict setups. Fixed.

## 3.2.1

### Fixed

- **Docker builds could fail on some platforms.** Native components now always compile correctly for the target platform during a Docker build.
- **Docker build could fail before a database existed yet.** Build steps that don't need a live database now skip that requirement.
- **The publish tool sometimes showed the wrong version number.** It now always reflects the actual installed version.
- **MCP server could hit import errors at startup.** Fixed a bundling issue affecting certain Node.js built-ins.

## 3.2.0 — Security hardening, journal reliability, and publish resilience

### Added

- **One-click reindex in the dashboard.** Refresh the search index across every project and your knowledge base at once; only one refresh runs at a time.
- **More reliable journal housekeeping.** Coordination across multiple running processes now happens through the database itself, preventing rare race conditions.
- **Safer handling of requests behind a proxy.** Rate limiting can now correctly identify real visitor addresses behind a trusted proxy, without being spoofable by default.
- **Stronger file-path safety checks** across the app, guarding against symlink tricks and access to sensitive system folders.
- **Bigger search results on request,** for when you need more than the default 50 matches in one go.

### Fixed

- **Logging out could be triggered from another site.** Closed this cross-site request vulnerability.
- **Old session tokens no longer expired.** Sessions now correctly time out after 30 days.
- **Publish pages were reachable without logging in.** Now require authentication.
- **A path-traversal weakness in project registration and publishing.** Fixed with stricter checks.
- **Exporting files as a ZIP could include files outside the intended scope.** Fixed.
- **A rare timing issue when editing project settings** could let a missing file go undetected. Fixed.
- **Occasional lost or duplicated journal entries** when two things happened in the exact same instant. Fixed.
- **Journal entries could lose their original start date** when re-summarized. Fixed.
- **Archiving old journal files could fail when moving across drives.** Now falls back to a copy instead of erroring.
- **A rare crash right after the journal shut down.** Now handled gracefully.
- **Ambiguous timestamps were silently misinterpreted.** A timestamp with no timezone is now rejected with a clear error instead of being guessed.
- **One broken document could stop an entire publish run.** It's now skipped with a warning instead.
- **Broken navigation for nested folders when publishing.** Fixed.
- **Duplicate page elements when publishing docs with matching names.** Now kept unique.
- **Broken links for folders with special characters when publishing.** Fixed.
- **Rough edges in the publish dialog.** The folder is now auto-selected, and a successful publish closes the dialog with a clear confirmation instead of updating silently.
- **Switching files quickly could briefly show stale content.** Fixed.
- **The project list could occasionally show outdated data after fast changes.** Fixed.

### Changed

- **Sturdier startup and build scripts,** reducing the chance of partial failures.
- **Test and lint runs no longer get cached incorrectly.**

---

## 3.1.1 — Publish template fixes & build repair

### Fixed

- **Broken diagrams showed an ugly error block.** Invalid diagrams are now hidden gracefully instead of displaying a large error message.
- **A build failure was blocking releases.** Fixed a type mismatch in the onboarding setup.

---

## 3.1.0 — User profile, security hardening, and reliability

### Added

- **User profile.** Kontexta can now store a short profile about you — name, role, goals, and preferences — so agents understand your context from the start. Missing sections are filled in automatically.
- **A tool for agents to read your profile,** so they can check it at the start of a session.
- **Profile prompts in the dashboard,** with a first-run wizard to help new users fill theirs in.
- **Login rate limiting.** Repeated failed login attempts from the same address are now temporarily locked out to block brute-force attempts.

### Fixed

- **Stronger protection against credential and command injection during git operations.**
- **A Windows-specific bug** that could misidentify normal folders as temporary or test paths.
- **Small reliability improvements to journal task tracking.**

### Changed

- **More robust journal entry parsing.**

---

## 3.0.1 — Stability & reliability fixes

### Fixed

- **Duplicate page elements in published docs** when two items shared the same name. Fixed.
- **Stronger protection against malformed content** breaking published pages.
- **Invalid values in API documentation badges** are now handled gracefully instead of breaking the page.
- **Glossary and API entries can now be linked to directly** with their own web addresses.

---

## 3.0.0 — Documentation publishing & developer experience

### Added

- **Publish your knowledge base as a documentation site.** A brand new publishing tool turns your vault into a browsable site, complete with API references, a glossary, and diagrams.
- **Projects now scan for files automatically the moment you register them,** instead of requiring a manual step.

### Fixed

- **Minor internal test and strict-mode reliability fixes.**

### Changed

- **Version bump to 3.0.0** for this major release.

---

## 2.0.10 — Reliability & developer experience improvements

### Fixed

- **WebSocket works on Cloud Workstations and reverse proxies.** The real-time connection for the status bar and file-watcher now shares the same port as the web app. Previously it needed its own port (3001), which is unreachable in many hosting environments. No config changes needed — it just works now.
- **Stray "WebSocket failed" error on page reload.** A one-time flicker on fresh page loads is gone. The connection is now properly torn down when React remounts components, so you'll no longer see a ghost error in the console after refreshing.
- **Dev server sometimes starting on port 3001 instead of 3000.** When you Ctrl-C out of the dev server, the background process could linger and hold port 3000. `pnpm dev:lite` now clears any leftover processes before starting, so it always binds port 3000.
- **Crash ("Module did not self-register") when running `pnpm dev:lite`.** The database driver was being loaded twice by webpack's hot-reload, causing it to fail on startup. Fixed — the dev server now starts cleanly.
- **ReferenceError: require is not defined.** Resolved Tailwind CSS typography import issue when running the dev server under Webpack (`pnpm dev:lite`).

### Added

- **`pnpm dev:lite` — a low-memory dev server.** Recommended for Cloud Workstations, small VMs, or any machine where `pnpm dev` crashes or feels sluggish. Uses less memory (capped at 1.5 GB), takes about the same time to start, and handles cleanup automatically. Run it with `pnpm dev:lite` from the repo root.

### Changed

- **Simpler Docker setup — one port instead of two.** The compose files no longer publish a separate WebSocket port. Only port 3000 needs to be exposed. Existing setups that mapped `3001` can drop that mapping.
- **Faster installs.** Removed 8 unused editor packages and deduplicated the database driver (was installed twice). `pnpm install` is faster and the installed footprint is smaller.
- **Node.js 22 is now the pinned version.** A `.nvmrc` file is included — run `nvm use` in the repo and you're on the right version automatically. This prevents a class of "native module" errors that happen when you switch Node versions mid-project.

---

## 2.0.8 — Login reliability

### Fixed

- **Login errors showed nothing.** If something went wrong during login or first-time setup, the form would silently reset with no feedback. Errors are now surfaced to the user with a clear message.
- **Config generation method updated.** Internal improvement to how config files are generated.

---

## 2.0.7 — Docker health check fix

### Fixed

- **Container marked unhealthy on startup.** The health check endpoint was requiring authentication even for localhost requests inside the container, causing Docker to think the app was down. Fixed — health checks from inside the container now work without a session.

---

## 2.0.6 — Glama MCP registry

### Added

- **Listed on Glama.** Kontexta is now discoverable on [Glama's MCP registry](https://glama.ai) with live status badges in the README and MCP manifest.

---

## 2.0.5 — Docker improvements & auth fixes

### Added

- **Configurable Docker setup via environment variables.** No more editing compose files directly:
  - `HOST_PORT` — which port to expose the web UI on
  - `DATA_DIR` — where to store your vault on the host
  - `PROJECT_DIR` — which folder on your machine to mount as projects (required)
- **Two Docker modes:** `docker-compose.yml` for building from source, `docker-compose.hub.yml` for pulling the pre-built image.

### Fixed

- **Login broken behind a reverse proxy (HTTP).** Sessions weren't sticking when the app was served over plain HTTP behind a proxy. Fixed.
- **First-run setup got stuck in a loop.** The setup page now loads on demand instead of being pre-built, so you can complete initial configuration without restarting the container.
- **Database setup failed in some Docker environments.** Auth migrations now always run on startup.

### Changed

- **`PROJECT_DIR` is required.** The container checks for it on startup and gives a clear error if missing, rather than silently misconfiguring paths.

---

## 2.0.4 — GitHub Copilot support

### Added

- **GitHub Copilot is now a supported agent.** Kontexta can onboard Copilot by scaffolding `.github/copilot-instructions.md` with the workflow rules block. No MCP config needed for Copilot — it's file-based.

---

## 2.0.3 — Stability & test suite

### Fixed

- **Several internal tests were broken** after UI and template changes. All 104 web tests are now passing, along with the full core and MCP suites.
- **`comprehensive-example` Hands template** had an invalid command format. Fixed.

---

## 2.0.2 — Journal data safety

### Fixed

- **Raw journal events could be deleted before being processed.** If housekeeping ran aggressively while distillation was stalled, unprocessed events could be permanently lost. Housekeeping now refuses to delete any log file that contains events newer than the last distillation checkpoint.

---

## 2.0.1 — Clean shutdown

### Fixed

- **In-progress work could be cut short on shutdown.** When the MCP server received a stop signal (Ctrl-C, Docker stop, etc.), it would exit immediately and potentially truncate an in-flight file write or database operation. The server now waits up to 10 seconds for any active work to complete before exiting.

---

## 2.0.0 — Journaling: persistent memory across sessions

The biggest release since launch. Kontexta now maintains a persistent, auto-updating journal of everything your agents do — automatically, with no changes to your workflow.

### What's new

- **Automatic session capture.** Every MCP tool call is silently recorded to a per-project event log. Nothing to configure, nothing to remember to call. Survives crashes and power loss.
- **Automatic distillation.** Raw events are periodically condensed into structured markdown summaries, organized by task or topic, and indexed alongside your knowledge base so agents can search them.
- **10 built-in activity patterns** are detected automatically: feature development, refactor, test cycles, error recovery, incident response, exploration, and more.
- **Voluntary annotations.** Agents can call `journal_note(text)` or `journal_intent(summary)` to mark decisions, pivots, or context worth preserving.
- **Git-aware.** Branch changes and new commits are captured automatically, with ticket IDs (e.g. `PROJ-123`) extracted and indexed for cross-referencing.
- **Journal panel in the dashboard.** Configure retention, distillation mode, and scheduling. View open tasks and live distillation status.
- **Enforcement modes.** `lenient` (default) — nudges agents when a backlog builds up. `strict` — blocks read tools until the backlog is distilled. `mechanical-only` — distillation runs in-process, no LLM involved.
- **Housekeeping tool.** `housekeep_journal` prunes old raw logs and archives cold tasks according to your retention settings.
- **Background scheduler.** When the dashboard is running, distillation runs every 15 minutes and housekeeping every 24 hours, deferring automatically when the MCP server is active.

### Removed

- **`journal_append` tool removed.** Replaced by automatic Layer 1 capture and the new `journal_note` / `journal_intent` tools. The manual journaling rule in agent context files is also gone — it's all automatic now.

### Updated

- Agent rules block bumped to `1.3.0` — re-run `onboard_agent` on your projects to get the updated guidance.
- MCP tool count: 50 → 52 (two new journal tools).

---

## 1.0.0 — Initial release (Brain + Hands + Eyes)

The first public release of Kontexta following the rename from mnexis. This entry summarizes everything shipped across ~30 pre-rename releases.

### Brain — knowledge vault

- Local markdown vault with two-way git sync.
- SQLite full-text search with stemming (`porter unicode61`) — searches titles and content across all your files.
- ~50 MCP tools covering read, write, search, organize, tag, history, and discovery.
- Every tool response includes a token estimate so agents can budget context.
- Web clipping via `clip_url` with auth-wall detection and SSRF protection.

### Hands — sandboxed commands

- Per-project `kontexta.json` registers shell commands as MCP tools.
- Strict sandbox: verified working directory, stripped environment, hard timeouts, no shell execution.
- Cryptographic confirmation tokens for high-risk commands.
- ReDoS-proof parameter validation.

### Eyes — feedback loop

- `whats_new` — catch up on what changed since your last session.
- `diff_against_disk` + `refresh_index` — detect and reconcile out-of-band changes.
- `journal_append` — manual session journaling (replaced by auto-capture in 2.0.0).

### Dashboard

- Three-pane layout (folders / files / content), light/dark theme.
- In-app tool catalogue at `/docs` with search.
- Visual `kontexta.json` editor with live validation.
- Real-time git sync status via WebSockets.
- Favorites, tags, web clipping, ZIP export, KB import.

### Distribution

- `npx -y kontexta-mcp` — zero-install MCP server with prebuilt binaries for Linux/macOS/Windows.
- `safiyu/kontexta:latest` — Docker image for the full dashboard.
- Listed on [Glama MCP Registry](https://glama.ai).

### Security

- SSRF protection blocks private/loopback IPs, cloud metadata endpoints, and redirect chains.
- Path containment checks on all file operations.
- Credential redaction strips secrets from git error output.
- Symlink-safe directory walkers.

### Naming

Renamed from **mnexis** → **kontexta**. Versioning reset to `1.0.0`. Pre-rename history (~30 releases, 0.1.0 → 9.5.2) is preserved in git.

export { getDataDir, getDbPath, ensureDataDir, resetDataDirCache, defaultDataDir, defaultDataDirDisplay, homeSensitivePrefixes } from "./util/paths.js";
export { createDatabase, getDatabase, isDatabaseOpen, closeDatabase, gracefulShutdown, SqliteDatabase, type Database, type SqliteRunResult, type SqliteOpenOptions, type SqliteStatement, type SqliteTransaction } from "./db/index.js";
import { createFile, readFile, updateFile, deleteFile, listFiles, moveFile, createFolder, deleteFolder, listProjectFolders, listProjectFoldersWithFiles, slugify, FOLDER_SCAN_SKIP_DIRS } from "./files/index.js";
export { createFile, readFile, updateFile, deleteFile, listFiles, moveFile, createFolder, deleteFolder, listProjectFolders, listProjectFoldersWithFiles, slugify, FOLDER_SCAN_SKIP_DIRS };
export { parseOutline, findSection, replaceSection, type OutlineNode } from "./files/sections.js";
export { assertPathInside, assertAbsolutePathInside } from "./util/safety.js";
export { INDEXED_EXTENSIONS, isIndexedFile, stripIndexedExt } from "./util/extensions.js";
export type { IndexedExt } from "./util/extensions.js";
export {
  addTags, removeTags, setFavorite, search, FtsQueryError,
  registerProject, unregisterProject, discoverFiles, refreshIndex, listTags, listTagsWithCounts, listProjects,
  findRelated, getTagsForFiles, findBacklinks, type RelatedFileRecord, type TagWithCount, type BacklinkRecord,
} from "./metadata/index.js";
export { getSetting, setSetting, deleteSetting } from "./metadata/settings.js";
export { formatGid, parseGid, isLocalGid, type GidParts } from "./identity/gid.js";
export { getMachineId, getMachineLabel, setMachineLabel, recordClientConnected, listClients, type ClientRecord } from "./identity/machine.js";
export { commitFile, commitDelete, getHistory, getDiff, restoreVersion } from "./git/index.js";
export { withLock, track, inFlightCount, isShuttingDown, setShuttingDown, awaitDrain } from "./util/safety.js";
export { computeContentClass, type ComputeContentClassArgs } from "./content-class/index.js";
export {
  RULE_BLOCK_VERSION,
  RULES_BLOCK_BODY,
  RULES_REFERENCE_BODY,
  KONTEXTA_MD,
  AGENTS_MD,
  SCAFFOLDS,
  detectAgentContextFiles,
  parseMarker,
  injectOrUpdate,
  syncAgentRules,
  checkAgentRulesStatus,
  SKILL_BRIDGE_REFRESH_COMMAND,
  skillBridgeRefreshCommands,
  InjectError,
  type AgentId,
  type ParseResult,
  type InjectResult,
  type SyncOpts,
  type SyncResult,
  type SyncResultEntry,
  type SyncSkippedEntry,
} from "./agent-rules/index.js";
export { createFileWatcher, type WatcherEvent } from "./watcher/index.js";
export { bundleSearch, type BundleFormat, type BundleOptions, type BundleResult, type BundleIncludedItem, type BundleSkippedItem } from "./bundle/index.js";
export { estimateTokensFromBuffer, estimateTokensFromString } from "./util/tokens.js";
export type * from "./types.js";
export { clipUrl, ClipError, type ClipErrorCode, type ClipUrlOptions } from "./clip/index.js";
export {
  whatsNew, resolveSince,
  type WhatsNewOptions, type WhatsNewResult, type WhatsNewEntry, type ChangeKind,
} from "./whats-new/index.js";
export {
  projectMap,
  type ProjectMapOptions, type ProjectMapResult, type ProjectMapStats,
} from "./project-map/index.js";
export * from "./journal/index.js";
export * from "./hooks/index.js";
export * from "./mcp-install/index.js";
export * from "./profile/index.js";
export * from "./calendar/index.js";
export * from "./inference/index.js";
export * from "./rerank/index.js";
export * from "./decision/index.js";
export { writeResource, readResource, listResources, deleteResource, resourceUrlFor, resourceSrcFor, mimeFor } from "./reports/resources.js";
export { sanitizeHtml } from "./reports/sanitize.js";
export * from "./storage/index.js";
export * from "./transfer/index.js";
export * from "./retrieval/index.js";
export * from "./actions/index.js";

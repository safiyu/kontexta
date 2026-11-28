export {
  chunkDocument,
  syncFileChunks,
  type TextChunk,
  type ChunkOptions,
} from "./chunker.js";
export {
  encodeVector,
  decodeVector,
  dotProduct,
  hasAnyEmbeddings,
  getEmbeddingStats,
  ensureChunksAndEmbeddings,
  type EmbeddingStats,
  type BackfillResult,
  type BackfillOptions,
} from "./vectors.js";
export {
  hybridSearch,
  selectBestLexicalChunk,
  type BestChunkHit,
  type HybridMatch,
  type HybridSearchFilters,
  type HybridSearchResult,
} from "./hybrid.js";
export {
  analyzeKnowledgeHygiene,
  type HygieneFileSummary,
  type DuplicatePair,
  type DictionaryOverlap,
  type StaleReference,
  type HygieneOptions,
  type HygieneReport,
} from "./hygiene.js";

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  Crosshair,
  ExternalLink,
  EyeOff,
  Maximize2,
  Network,
  Search,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import {
  computeFitTransform,
  computeGraphLayout,
  edgeCurvePath,
  nodeRadius,
  type GraphEdge,
  type GraphNode,
  type LayoutMode,
  type Pos,
} from "./graph-layout";
import { AppRail } from "@/components/layout/app-rail";

interface ProjectSummary {
  id: number;
  name: string;
}

type LabelMode = "auto" | "all" | "focus";

function nodeColor(cc: GraphNode["content_class"]): string {
  switch (cc) {
    case "dictionary":
      return "#f59e0b";
    case "note":
      return "#38bdf8";
    case "project":
      return "#fb7185";
    case "journal":
      return "#c084fc";
    default:
      return "#94a3b8";
  }
}

function nodeGradId(cc: GraphNode["content_class"]): string {
  switch (cc) {
    case "dictionary":
      return "url(#kg-grad-dictionary)";
    case "note":
      return "url(#kg-grad-note)";
    case "project":
      return "url(#kg-grad-project)";
    case "journal":
      return "url(#kg-grad-journal)";
    default:
      return "url(#kg-grad-default)";
  }
}

export function GraphClient() {
  const router = useRouter();
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [scope, setScope] = useState<string>("kb");
  const [includeJournal, setIncludeJournal] = useState(false);
  const [classFilter, setClassFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("");
  const [showTagEdges, setShowTagEdges] = useState(true);
  const [showSemanticEdges, setShowSemanticEdges] = useState(true);
  const [hideOrphans, setHideOrphans] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);

  const [layoutMode, setLayoutMode] = useState<LayoutMode>("force");
  const [labelsMode, setLabelsMode] = useState<LabelMode>("auto");
  const [localFocusHops, setLocalFocusHops] = useState<0 | 1 | 2>(0);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [positions, setPositions] = useState<Map<number, Pos>>(new Map());
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 1000, h: 680 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Pos>({ x: 500, y: 340 });

  // Lazy inline file preview inside inspector drawer
  const [previewContent, setPreviewContent] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const dragStateRef = useRef<{ id: number; startClientX: number; startClientY: number } | null>(null);
  const didDragRef = useRef(false);
  const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const initialFitAppliedRef = useRef(false);
  const cameraRef = useRef({ zoom, pan });
  cameraRef.current = { zoom, pan };

  const loadGraph = useCallback(
    async (nextScope: string, withJournal: boolean, signal?: AbortSignal) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (withJournal) params.set("include_journal", "1");
        if (nextScope !== "all") params.set("project_id", nextScope);
        const qs = params.toString();
        const url = qs ? `/api/graph?${qs}` : "/api/graph";
        const res = await fetch(url, { cache: "no-store", signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (signal?.aborted) return;
        setNodes(data.nodes ?? []);
        setEdges(data.edges ?? []);
        setAvailableTags(data.tags ?? []);
        if (Array.isArray(data.projects)) setProjects(data.projects);
      } catch (e: any) {
        if (e?.name === "AbortError" || signal?.aborted) return;
        toast.error(`Failed to load knowledge graph: ${e?.message ?? "Error"}`);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadGraph(scope, includeJournal, controller.signal);
    return () => controller.abort();
  }, [loadGraph, scope, includeJournal]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        setViewport({ w: nextW, h: nextH });
        if (!initialFitAppliedRef.current && positionsRef.current.size > 0) {
          initialFitAppliedRef.current = true;
          const fit = computeFitTransform(positionsRef.current, nextW, nextH);
          setZoom(fit.zoom);
          setPan(fit.pan);
        }
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Nodes matching class & tag filters (before orphan/local isolation)
  const baseNodes = useMemo(() => {
    return nodes.filter((n) => {
      if (classFilter !== "all" && n.content_class !== classFilter) return false;
      if (tagFilter && !n.tags.includes(tagFilter)) return false;
      return true;
    });
  }, [nodes, classFilter, tagFilter]);

  const baseNodeIds = useMemo(() => new Set(baseNodes.map((n) => n.id)), [baseNodes]);

  const isEdgeVisibleKind = useCallback(
    (e: GraphEdge) =>
      e.kind === "link" ||
      (e.kind === "tag" && showTagEdges) ||
      (e.kind === "semantic" && showSemanticEdges),
    [showTagEdges, showSemanticEdges]
  );

  const baseEdges = useMemo(
    () =>
      edges.filter(
        (e) =>
          isEdgeVisibleKind(e) &&
          baseNodeIds.has(e.source) &&
          baseNodeIds.has(e.target)
      ),
    [edges, isEdgeVisibleKind, baseNodeIds]
  );

  const fullDegreeMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const e of edges) {
      if (!isEdgeVisibleKind(e)) continue;
      map.set(e.source, (map.get(e.source) ?? 0) + 1);
      map.set(e.target, (map.get(e.target) ?? 0) + 1);
    }
    return map;
  }, [edges, isEdgeVisibleKind]);

  const orphanCount = useMemo(
    () => baseNodes.filter((n) => (fullDegreeMap.get(n.id) ?? 0) === 0).length,
    [baseNodes, fullDegreeMap]
  );

  // N-hop local neighborhood around selectedId when localFocusHops > 0
  const localNeighborhoodIds = useMemo(() => {
    if (localFocusHops === 0 || selectedId == null || !baseNodeIds.has(selectedId)) return null;
    const adj = new Map<number, number[]>(baseNodes.map((n) => [n.id, []]));
    for (const e of baseEdges) {
      adj.get(e.source)?.push(e.target);
      adj.get(e.target)?.push(e.source);
    }
    const visited = new Set<number>([selectedId]);
    let frontier = [selectedId];
    for (let hop = 0; hop < localFocusHops; hop++) {
      const next: number[] = [];
      for (const id of frontier) {
        for (const nbr of adj.get(id) ?? []) {
          if (!visited.has(nbr)) {
            visited.add(nbr);
            next.push(nbr);
          }
        }
      }
      frontier = next;
    }
    return visited;
  }, [localFocusHops, selectedId, baseNodeIds, baseNodes, baseEdges]);

  const visibleNodes = useMemo(() => {
    return baseNodes.filter((n) => {
      if (localNeighborhoodIds && !localNeighborhoodIds.has(n.id)) return false;
      if (hideOrphans && (fullDegreeMap.get(n.id) ?? 0) === 0) return false;
      return true;
    });
  }, [baseNodes, localNeighborhoodIds, hideOrphans, fullDegreeMap]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(
    () =>
      baseEdges.filter(
        (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
      ),
    [baseEdges, visibleNodeIds]
  );

  const degreeMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const e of visibleEdges) {
      map.set(e.source, (map.get(e.source) ?? 0) + 1);
      map.set(e.target, (map.get(e.target) ?? 0) + 1);
    }
    return map;
  }, [visibleEdges]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const normalizedId = q.startsWith("#") ? q.slice(1) : q;
    return visibleNodes.filter(
      (n) => n.title.toLowerCase().includes(q) || String(n.id) === normalizedId || String(n.id).includes(q)
    );
  }, [visibleNodes, searchQuery]);

  const searchMatchIds = useMemo(
    () => new Set(searchMatches.map((n) => n.id)),
    [searchMatches]
  );

  const radialFocusId = layoutMode === "radial" ? selectedId : null;

  useEffect(() => {
    const nextPositions = computeGraphLayout(
      visibleNodes,
      visibleEdges,
      layoutMode,
      radialFocusId
    );
    setPositions(nextPositions);
    const fit = computeFitTransform(nextPositions, viewportRef.current.w, viewportRef.current.h);
    setZoom(fit.zoom);
    setPan(fit.pan);
  }, [visibleNodes, visibleEdges, layoutMode, radialFocusId, localFocusHops]);

  const fitView = useCallback(() => {
    const fit = computeFitTransform(positions, viewport.w, viewport.h);
    setZoom(fit.zoom);
    setPan(fit.pan);
  }, [positions, viewport.w, viewport.h]);

  const centerOnNode = useCallback(
    (id: number, targetZoom?: number) => {
      const p = positions.get(id);
      if (!p) return;
      const z = targetZoom ?? Math.max(zoom, 1.05);
      setZoom(z);
      setPan({
        x: viewport.w / 2 - p.x * z,
        y: viewport.h / 2 - p.y * z,
      });
    },
    [positions, viewport.w, viewport.h, zoom]
  );

  const activeFocusId = hoveredId ?? selectedId;
  const neighborIds = useMemo(() => {
    const set = new Set<number>();
    if (activeFocusId == null) return set;
    set.add(activeFocusId);
    for (const e of visibleEdges) {
      if (e.source === activeFocusId) set.add(e.target);
      if (e.target === activeFocusId) set.add(e.source);
    }
    return set;
  }, [activeFocusId, visibleEdges]);

  const selectedNode = useMemo(
    () => visibleNodes.find((n) => n.id === selectedId) ?? null,
    [visibleNodes, selectedId]
  );

  const selectedConnections = useMemo(() => {
    if (!selectedNode) return { backlinks: [], semanticLinks: [], tagLinks: [] };
    const byId = new Map(visibleNodes.map((n) => [n.id, n]));
    const backlinks: Array<{ node: GraphNode; weight: number }> = [];
    const semanticLinks: Array<{
      node: GraphNode;
      similarity: number;
      method?: "embedding" | "tfidf";
    }> = [];
    const tagLinks: Array<{ node: GraphNode; sharedTags?: string[] }> = [];
    const seenLink = new Set<number>();
    const seenSemantic = new Set<number>();
    const seenTag = new Set<number>();
    for (const e of visibleEdges) {
      const otherId =
        e.source === selectedNode.id ? e.target : e.target === selectedNode.id ? e.source : null;
      if (otherId == null) continue;
      const other = byId.get(otherId);
      if (!other) continue;
      if (e.kind === "link") {
        if (!seenLink.has(otherId)) {
          seenLink.add(otherId);
          backlinks.push({ node: other, weight: e.weight });
        }
      } else if (e.kind === "semantic") {
        if (!seenSemantic.has(otherId)) {
          seenSemantic.add(otherId);
          semanticLinks.push({
            node: other,
            similarity: e.similarity ?? e.weight,
            method: e.method,
          });
        }
      } else if (!seenTag.has(otherId)) {
        seenTag.add(otherId);
        tagLinks.push({ node: other, sharedTags: e.sharedTags });
      }
    }
    semanticLinks.sort((a, b) => b.similarity - a.similarity || a.node.id - b.node.id);
    return { backlinks, semanticLinks, tagLinks };
  }, [selectedNode, visibleNodes, visibleEdges]);

  // Lazy-load snippet preview for selected node
  useEffect(() => {
    if (!selectedNode) {
      setPreviewContent(null);
      setPreviewLoading(false);
      return;
    }
    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewContent(null);
    fetch(`/api/files/${selectedNode.id}`, { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (controller.signal.aborted) return;
        if (typeof data?.content === "string" && data.content.trim().length > 0) {
          setPreviewContent(data.content.slice(0, 1200));
        } else {
          setPreviewContent(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreviewContent(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false);
      });
    return () => controller.abort();
  }, [selectedNode?.id]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") {
        if (e.key === "Escape") {
          target?.blur();
          setSearchFocused(false);
        }
        return;
      }
      if (e.key === "Escape") {
        setSelectedId(null);
        setLocalFocusHops(0);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        fitView();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))));
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom((z) => Math.max(0.08, Number((z - 0.15).toFixed(2))));
      } else if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fitView]);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Pos => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const ctm = typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
      if (ctm && typeof svg.createSVGPoint === "function") {
        const pt = svg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const svgPt = pt.matrixTransform(ctm.inverse());
        return {
          x: (svgPt.x - pan.x) / zoom,
          y: (svgPt.y - pan.y) / zoom,
        };
      }
      const rect = svg.getBoundingClientRect();
      const sx = rect.width ? ((clientX - rect.left) / rect.width) * viewport.w : 0;
      const sy = rect.height ? ((clientY - rect.top) / rect.height) * viewport.h : 0;
      return {
        x: (sx - pan.x) / zoom,
        y: (sy - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom, viewport.w, viewport.h]
  );

  // Cursor-centered wheel zoom
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { zoom: curZoom, pan: curPan } = cameraRef.current;
      const factor = e.deltaY > 0 ? 0.9 : 1.1;
      const nextZoom = Math.min(3.0, Math.max(0.08, Number((curZoom * factor).toFixed(3))));
      if (nextZoom === curZoom) return;

      const rect = svg.getBoundingClientRect();
      const vw = viewportRef.current.w;
      const vh = viewportRef.current.h;
      const sx = rect.width ? ((e.clientX - rect.left) / rect.width) * vw : vw / 2;
      const sy = rect.height ? ((e.clientY - rect.top) / rect.height) * vh : vh / 2;
      const wx = (sx - curPan.x) / curZoom;
      const wy = (sy - curPan.y) / curZoom;

      setZoom(nextZoom);
      setPan({ x: sx - wx * nextZoom, y: sy - wy * nextZoom });
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [loading, visibleNodes.length]);

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragStateRef.current) {
      const distMoved = Math.hypot(
        e.clientX - dragStateRef.current.startClientX,
        e.clientY - dragStateRef.current.startClientY
      );
      if (distMoved > 4) didDragRef.current = true;
      if (didDragRef.current) {
        const pt = clientToWorld(e.clientX, e.clientY);
        const id = dragStateRef.current.id;
        setPositions((prev) => {
          const next = new Map(prev);
          next.set(id, pt);
          return next;
        });
      }
    } else if (panStartRef.current) {
      const svg = svgRef.current;
      const ctm = svg && typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
      const scaleX = ctm && ctm.a ? 1 / ctm.a : 1;
      const scaleY = ctm && ctm.d ? 1 / ctm.d : 1;
      const dx = (e.clientX - panStartRef.current.clientX) * scaleX;
      const dy = (e.clientY - panStartRef.current.clientY) * scaleY;
      if (Math.hypot(dx, dy) > 4) didDragRef.current = true;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
    }
  };

  const handleSvgPointerUp = () => {
    dragStateRef.current = null;
    panStartRef.current = null;
  };

  const handleSvgPointerLeave = () => {
    dragStateRef.current = null;
    panStartRef.current = null;
    didDragRef.current = false;
  };

  const shouldRenderLabel = (node: GraphNode, deg: number): boolean => {
    if (labelsMode === "all") return true;
    if (labelsMode === "focus") {
      return activeFocusId != null ? neighborIds.has(node.id) : deg >= 3;
    }
    // "auto": show all when concise (<= 30 nodes), otherwise neighbors + search matches + high-degree hubs
    if (visibleNodes.length <= 30) return true;
    if (node.id === selectedId || node.id === hoveredId) return true;
    if (activeFocusId != null && neighborIds.has(node.id)) return true;
    if (searchMatchIds.has(node.id)) return true;
    return deg >= 2;
  };

  const legendItems = [
    { key: "dictionary", label: "Dictionary", color: "#f59e0b" },
    { key: "note", label: "Note", color: "#38bdf8" },
    { key: "project", label: "Project", color: "#fb7185" },
    ...(includeJournal ? [{ key: "journal", label: "Journal", color: "#c084fc" }] : []),
  ];

  const hasActiveFilters =
    classFilter !== "all" || tagFilter !== "" || searchQuery !== "" || hideOrphans || localFocusHops > 0;

  return (
    <div className="h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <header className="h-14 px-4 sm:px-6 border-b border-[var(--border)] bg-[var(--bg-secondary)]/85 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
            Vault
          </button>
          <div className="flex items-center gap-2 font-bold text-sm tracking-wide">
            <Network className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            <span>Knowledge Graph</span>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-[var(--bg-primary)] border border-[var(--border)] text-[11px] font-mono text-[var(--text-secondary)]">
            {visibleNodes.length} nodes · {visibleEdges.length} edges
          </span>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value)}
            aria-label="Filter graph scope"
            className="px-2.5 py-1 text-xs bg-[var(--bg-primary)] border border-[var(--border)] rounded-md outline-none cursor-pointer"
          >
            <option value="all">All vault</option>
            <option value="kb">KB only</option>
            {projects.map((p) => (
              <option key={p.id} value={String(p.id)}>
                Project: {p.name}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <AppRail />
        <div ref={containerRef} className="flex-1 relative overflow-hidden bp-grid">
          {/* Floating glass HUD: search, layout, edge & node filters */}
          <div className="absolute top-3 left-3 right-3 z-10 flex flex-wrap items-center gap-2 pointer-events-none">
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-[var(--bg-secondary)]/85 backdrop-blur-md border border-[var(--border)] shadow-lg">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] pointer-events-none"
                  aria-hidden
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && searchMatches.length > 0) {
                      e.preventDefault();
                      const top = searchMatches[0];
                      setSelectedId(top.id);
                      centerOnNode(top.id, Math.max(zoom, 1.1));
                      setSearchFocused(false);
                    }
                  }}
                  placeholder="Find node or #id… (/)"
                  className="pl-8 pr-6 py-1 text-xs bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg outline-none focus:border-[var(--accent)] w-44 sm:w-52"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear node search"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden />
                  </button>
                )}

                {searchFocused && searchQuery.trim() && searchMatches.length > 0 && (
                  <div className="absolute left-0 top-full mt-1.5 w-64 max-h-60 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/95 backdrop-blur-md shadow-xl p-1 space-y-0.5 z-30">
                    {searchMatches.slice(0, 8).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setSelectedId(n.id);
                          centerOnNode(n.id, Math.max(zoom, 1.1));
                          setSearchFocused(false);
                        }}
                        className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--accent-soft)] flex items-center gap-2 text-xs"
                      >
                        <span
                          className="w-2 h-2 rounded-full bp-keep-round shrink-0"
                          style={{ backgroundColor: nodeColor(n.content_class) }}
                        />
                        <span className="truncate font-medium">{n.title}</span>
                        <span className="ml-auto text-[10px] font-mono text-[var(--text-secondary)]">
                          #{n.id}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative flex items-center bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg px-2 py-1">
                <Tag className="w-3 h-3 text-[var(--text-secondary)] mr-1.5 shrink-0" aria-hidden />
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  aria-label="Filter by tag"
                  className="text-xs bg-transparent outline-none cursor-pointer max-w-[130px]"
                >
                  <option value="">All tags</option>
                  {availableTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-[var(--bg-secondary)]/85 backdrop-blur-md border border-[var(--border)] shadow-lg">
              <div
                role="group"
                aria-label="Layout mode"
                className="inline-flex items-center border border-[var(--border)] rounded-lg overflow-hidden bg-[var(--bg-primary)]"
              >
                {(["force", "radial", "cluster"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLayoutMode(mode)}
                    aria-pressed={layoutMode === mode}
                    className={`px-2.5 py-1 text-xs capitalize transition-colors ${
                      layoutMode === mode
                        ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                        : "hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowTagEdges((v) => !v)}
                aria-pressed={showTagEdges}
                className={`btn btn-sm text-xs ${showTagEdges ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                title="Show edges between files sharing tags"
              >
                {showTagEdges ? "Links + Tags" : "Links only"}
              </button>

              <button
                type="button"
                onClick={() => setShowSemanticEdges((v) => !v)}
                aria-pressed={showSemanticEdges}
                className={`btn btn-sm text-xs ${showSemanticEdges ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400" : ""}`}
                title="Show semantic similarity edges (embeddings or keyword similarity)"
              >
                Semantic
              </button>

              <button
                type="button"
                onClick={() => setHideOrphans((v) => !v)}
                aria-pressed={hideOrphans}
                className={`btn btn-sm text-xs inline-flex items-center gap-1 ${hideOrphans ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
                title="Hide disconnected nodes"
              >
                <EyeOff className="w-3.5 h-3.5" aria-hidden />
                Hide orphans{orphanCount > 0 ? ` (${orphanCount})` : ""}
              </button>

              <button
                type="button"
                onClick={() => setIncludeJournal((v) => !v)}
                aria-pressed={includeJournal}
                className={`btn btn-sm text-xs inline-flex items-center gap-1 ${includeJournal ? "border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`}
              >
                <CalendarDays className="w-3.5 h-3.5" aria-hidden />
                Journal
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setClassFilter("all");
                    setTagFilter("");
                    setSearchQuery("");
                    setHideOrphans(false);
                    setLocalFocusHops(0);
                  }}
                  className="btn btn-sm btn-outline text-xs"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="h-full flex items-center justify-center text-sm text-[var(--text-secondary)]">
              Building knowledge graph…
            </div>
          ) : visibleNodes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
              <Network className="w-10 h-10 opacity-30" aria-hidden />
              <p className="text-sm font-medium">No files match these graph filters</p>
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${viewport.w} ${viewport.h}`}
              className="w-full h-full select-none cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                if (e.target === svgRef.current) {
                  didDragRef.current = false;
                  panStartRef.current = {
                    clientX: e.clientX,
                    clientY: e.clientY,
                    panX: pan.x,
                    panY: pan.y,
                  };
                }
              }}
              onClick={(e) => {
                if (e.target === svgRef.current && !didDragRef.current) {
                  setSelectedId(null);
                  setLocalFocusHops(0);
                }
                didDragRef.current = false;
              }}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={handleSvgPointerLeave}
            >
              <defs>
                <radialGradient id="kg-grad-dictionary" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#fde68a" />
                  <stop offset="100%" stopColor="#d97706" />
                </radialGradient>
                <radialGradient id="kg-grad-note" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#bae6fd" />
                  <stop offset="100%" stopColor="#0284c7" />
                </radialGradient>
                <radialGradient id="kg-grad-project" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#fecdd3" />
                  <stop offset="100%" stopColor="#e11d48" />
                </radialGradient>
                <radialGradient id="kg-grad-journal" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#e9d5ff" />
                  <stop offset="100%" stopColor="#9333ea" />
                </radialGradient>
                <radialGradient id="kg-grad-default" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#e2e8f0" />
                  <stop offset="100%" stopColor="#64748b" />
                </radialGradient>
                <filter id="kg-glow" x="-40%" y="-40%" width="180%" height="180%">
                  <feGaussianBlur stdDeviation="3.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                <marker
                  id="kg-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" fillOpacity="0.85" />
                </marker>
                <marker
                  id="kg-arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#fbbf24" />
                </marker>
              </defs>

              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {visibleEdges.map((e, i) => {
                  const pa = positions.get(e.source);
                  const pb = positions.get(e.target);
                  if (!pa || !pb) return null;
                  const targetDeg = degreeMap.get(e.target) ?? 0;
                  const rTarget = nodeRadius(targetDeg);
                  const isConnectedToFocus =
                    activeFocusId != null &&
                    (e.source === activeFocusId || e.target === activeFocusId);
                  const dimmed = activeFocusId != null && !isConnectedToFocus;
                  const d = edgeCurvePath(pa, pb, rTarget, e.kind !== "tag");
                  if (!d) return null;

                  const strokeColor =
                    e.kind === "link"
                      ? "#f59e0b"
                      : e.kind === "semantic"
                        ? "#10b981"
                        : "#64748b";
                  const strokeWidth =
                    e.kind === "semantic"
                      ? isConnectedToFocus
                        ? 2
                        : 1.3
                      : isConnectedToFocus
                        ? e.kind === "link"
                          ? 2.4
                          : 1.8
                        : e.kind === "link"
                          ? 1.7
                          : Math.min(1.5, 0.7 + e.weight * 0.25);
                  const strokeOpacity = dimmed
                    ? 0.08
                    : isConnectedToFocus
                      ? 0.95
                      : e.kind === "link"
                        ? 0.65
                        : e.kind === "semantic"
                          ? Math.max(0.28, Math.min(0.68, (e.similarity ?? e.weight ?? 0.5) * 0.75))
                          : 0.3;

                  return (
                    <path
                      key={`${e.kind}-${e.source}-${e.target}-${i}`}
                      d={d}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={strokeWidth}
                      strokeDasharray={
                        e.kind === "tag" ? "4 3" : e.kind === "semantic" ? "2 3" : undefined
                      }
                      markerEnd={
                        e.kind === "link"
                          ? isConnectedToFocus
                            ? "url(#kg-arrow-active)"
                            : "url(#kg-arrow)"
                          : undefined
                      }
                      opacity={strokeOpacity}
                    />
                  );
                })}

                {visibleNodes.map((node) => {
                  const p = positions.get(node.id);
                  if (!p) return null;
                  const deg = degreeMap.get(node.id) ?? 0;
                  const r = nodeRadius(deg);
                  const isSelected = node.id === selectedId;
                  const isHovered = node.id === hoveredId;
                  const isSearchHit = searchMatchIds.has(node.id);
                  const dimmed =
                    (activeFocusId != null && !neighborIds.has(node.id)) ||
                    (searchQuery.trim().length > 0 && !isSearchHit && !isSelected);
                  const showLabel = shouldRenderLabel(node, deg);
                  const displayTitle =
                    node.title.length > 26 ? `${node.title.slice(0, 24)}…` : node.title;
                  const pillW = Math.max(46, displayTitle.length * 6.2 + 14);

                  return (
                    <g
                      key={node.id}
                      transform={`translate(${p.x}, ${p.y})`}
                      opacity={dimmed ? 0.2 : 1}
                      className="cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        didDragRef.current = false;
                        dragStateRef.current = {
                          id: node.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                        };
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!didDragRef.current) {
                          setSelectedId(node.id);
                        }
                        didDragRef.current = false;
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        router.push(`/?file=${node.id}`);
                      }}
                      onMouseEnter={() => setHoveredId(node.id)}
                      onMouseLeave={() => setHoveredId((cur) => (cur === node.id ? null : cur))}
                    >
                      {(isSelected || isHovered || isSearchHit) && (
                        <circle
                          r={r + 5}
                          fill="none"
                          stroke={isSelected ? "#ffffff" : nodeColor(node.content_class)}
                          strokeWidth={isSelected ? 2 : 1.5}
                          opacity={isSelected ? 0.9 : 0.65}
                        />
                      )}
                      <circle
                        r={r}
                        fill={nodeGradId(node.content_class)}
                        stroke={isSelected ? "#ffffff" : "var(--bg-primary)"}
                        strokeWidth={isSelected ? 2.2 : 1.5}
                        filter={isSelected || isHovered ? "url(#kg-glow)" : undefined}
                      />
                      {showLabel && (
                        <g transform={`translate(0, ${r + 14})`} className="pointer-events-none">
                          <rect
                            x={-pillW / 2}
                            y={-9}
                            width={pillW}
                            height={16}
                            rx={4}
                            fill="var(--bg-primary)"
                            fillOpacity={0.86}
                            stroke="var(--border)"
                            strokeOpacity={isSelected ? 0.9 : 0.35}
                            strokeWidth={0.75}
                          />
                          <text
                            y={2.5}
                            textAnchor="middle"
                            className="fill-[var(--text-primary)] text-[10px] font-medium"
                          >
                            {displayTitle}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Bottom-left interactive Legend */}
          <div className="absolute bottom-3 left-3 z-10 px-2.5 py-1.5 rounded-lg bg-[var(--bg-secondary)]/90 backdrop-blur-md border border-[var(--border)] text-[11px] flex flex-wrap items-center gap-1.5 shadow-sm">
            {legendItems.map((item) => {
              const active = classFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setClassFilter(active ? "all" : item.key)}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded transition-colors ${
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                      : classFilter !== "all"
                        ? "opacity-45 hover:opacity-90"
                        : "hover:bg-[var(--bg-tertiary)]"
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full bp-keep-round"
                    style={{ backgroundColor: item.color }}
                  />
                  {item.label}
                </button>
              );
            })}
            <span className="text-[var(--text-secondary)] pl-1">
              · Arrow = Link · Dashed = Shared Tag · Dotted = Semantic
            </span>
          </div>

          {/* Bottom-right floating Camera & Label controls */}
          <div className="absolute bottom-3 right-3 z-10 flex flex-wrap items-center gap-1.5">
            {selectedNode && (
              <button
                type="button"
                onClick={() =>
                  setLocalFocusHops((h) => (h === 0 ? 1 : h === 1 ? 2 : 0))
                }
                aria-pressed={localFocusHops > 0}
                className={`btn btn-sm text-xs bg-[var(--bg-secondary)]/90 backdrop-blur-md ${
                  localFocusHops > 0 ? "border-[var(--accent)] text-[var(--accent)]" : ""
                }`}
                title="Isolate N-hop neighborhood around selected node"
              >
                {localFocusHops === 0 ? "Local: Off" : `Local: ${localFocusHops}-hop`}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setLabelsMode((m) => (m === "auto" ? "all" : m === "all" ? "focus" : "auto"))
              }
              className="btn btn-sm text-xs bg-[var(--bg-secondary)]/90 backdrop-blur-md"
              title="Cycle node label visibility"
            >
              Labels: {labelsMode}
            </button>

            <div className="flex items-center border border-[var(--border)] rounded-md overflow-hidden bg-[var(--bg-secondary)]/90 backdrop-blur-md shadow-sm">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.08, Number((z - 0.15).toFixed(2))))}
                className="p-1.5 hover:bg-[var(--bg-tertiary)]"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden />
              </button>
              <span className="px-2 text-[11px] font-mono text-[var(--text-secondary)] border-x border-[var(--border)]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.15).toFixed(2))))}
                className="p-1.5 hover:bg-[var(--bg-tertiary)] border-r border-[var(--border)]"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden />
              </button>
              <button
                type="button"
                onClick={fitView}
                className="p-1.5 hover:bg-[var(--bg-tertiary)]"
                aria-label="Reset zoom"
                title="Fit graph to view (F)"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden />
              </button>
            </div>
          </div>
        </div>

        {selectedNode && (
          <aside className="absolute md:static right-0 top-0 bottom-0 z-20 w-96 max-w-full shrink-0 border-l border-[var(--border)] bg-[var(--bg-secondary)]/95 backdrop-blur-md p-4 overflow-y-auto space-y-4 shadow-2xl md:shadow-none">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                  <span
                    className="w-2 h-2 rounded-full bp-keep-round"
                    style={{ backgroundColor: nodeColor(selectedNode.content_class) }}
                  />
                  #{selectedNode.id} · {selectedNode.content_class ?? selectedNode.storage_type}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(null);
                    setLocalFocusHops(0);
                  }}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Close
                </button>
              </div>
              <h2 className="text-base font-bold leading-snug">{selectedNode.title}</h2>
              <p className="text-xs text-[var(--text-secondary)] break-all">{selectedNode.path}</p>
              {selectedNode.updated_at && (
                <p className="text-[11px] font-mono text-[var(--text-tertiary)]">
                  Updated {selectedNode.updated_at}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => router.push(`/?file=${selectedNode.id}`)}
                className="btn btn-sm btn-primary flex-1 inline-flex items-center justify-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden />
                Open in Vault
              </button>
              <button
                type="button"
                onClick={() => centerOnNode(selectedNode.id)}
                className="btn btn-sm inline-flex items-center gap-1"
                title="Center view on this node"
              >
                <Crosshair className="w-3.5 h-3.5" aria-hidden />
                Center
              </button>
              <button
                type="button"
                onClick={() => setLocalFocusHops((h) => (h === 1 ? 0 : 1))}
                aria-pressed={localFocusHops === 1}
                className={`btn btn-sm ${localFocusHops === 1 ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
                title="Show only 1-hop neighbors"
              >
                1-hop
              </button>
            </div>

            {selectedNode.tags.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  Tags
                </div>
                <div className="flex flex-wrap gap-1">
                  {selectedNode.tags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTagFilter((cur) => (cur === t ? "" : t))}
                      className={`px-2 py-0.5 rounded border text-[11px] transition-colors ${
                        tagFilter === t
                          ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent)]"
                          : "bg-amber-accent/10 border-amber-accent/20 hover:border-[var(--accent)]"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(previewLoading || previewContent) && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  Preview
                </div>
                {previewLoading ? (
                  <div className="text-xs text-[var(--text-secondary)] italic">Loading preview…</div>
                ) : (
                  <pre className="max-h-44 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] p-2.5 text-xs whitespace-pre-wrap font-mono text-[var(--text-secondary)] leading-relaxed">
                    {previewContent}
                  </pre>
                )}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  Backlinks ({selectedConnections.backlinks.length})
                </div>
                {selectedConnections.backlinks.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] italic">No backlinks.</p>
                ) : (
                  <div className="space-y-1">
                    {selectedConnections.backlinks.map(({ node }) => (
                      <button
                        key={`link-${node.id}`}
                        type="button"
                        onClick={() => {
                          setSelectedId(node.id);
                          centerOnNode(node.id);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-md border border-[var(--border)] hover:bg-[var(--accent-soft)] transition-colors"
                      >
                        <div className="text-xs font-medium truncate">{node.title}</div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          #{node.id} · backlink
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  Semantically Related ({selectedConnections.semanticLinks.length})
                </div>
                {selectedConnections.semanticLinks.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] italic">No semantic links.</p>
                ) : (
                  <div className="space-y-1">
                    {selectedConnections.semanticLinks.map(({ node, similarity, method }) => (
                      <button
                        key={`semantic-${node.id}`}
                        type="button"
                        onClick={() => {
                          setSelectedId(node.id);
                          centerOnNode(node.id);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-md border border-[var(--border)] hover:bg-[var(--accent-soft)] transition-colors"
                      >
                        <div className="text-xs font-medium truncate">{node.title}</div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          #{node.id} · {Math.round(similarity * 100)}% match ·{" "}
                          {method === "embedding" ? "AI" : "keywords"}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                  Shared Tags ({selectedConnections.tagLinks.length})
                </div>
                {selectedConnections.tagLinks.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] italic">No shared-tag links.</p>
                ) : (
                  <div className="space-y-1">
                    {selectedConnections.tagLinks.map(({ node, sharedTags }) => (
                      <button
                        key={`tag-${node.id}`}
                        type="button"
                        onClick={() => {
                          setSelectedId(node.id);
                          centerOnNode(node.id);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-md border border-[var(--border)] hover:bg-[var(--accent-soft)] transition-colors"
                      >
                        <div className="text-xs font-medium truncate">{node.title}</div>
                        <div className="text-[10px] text-[var(--text-secondary)]">
                          #{node.id} · tags: {sharedTags?.join(", ")}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

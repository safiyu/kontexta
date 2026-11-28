"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarDays, ExternalLink, Network, RotateCcw, Search, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";

interface GraphNode {
  id: number;
  title: string;
  path: string;
  project_id: number | null;
  storage_type: string;
  content_class: "dictionary" | "note" | "journal" | "project" | null;
  tags: string[];
}

interface GraphEdge {
  source: number;
  target: number;
  kind: "link" | "tag";
  weight: number;
  sharedTags?: string[];
}

interface Pos {
  x: number;
  y: number;
}

const WIDTH = 1000;
const HEIGHT = 680;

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

function computeForceLayout(nodes: GraphNode[], edges: GraphEdge[]): Map<number, Pos> {
  const pos = new Map<number, Pos>();
  const n = nodes.length;
  if (n === 0) return pos;

  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const radius = Math.min(WIDTH, HEIGHT) * 0.34;

  // Deterministic circular placement so layout doesn't jump randomly across renders
  nodes.forEach((node, i) => {
    const angle = (2 * Math.PI * i) / n;
    pos.set(node.id, {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    });
  });

  if (n === 1) {
    pos.set(nodes[0].id, { x: cx, y: cy });
    return pos;
  }

  const vel = new Map<number, Pos>(nodes.map((node) => [node.id, { x: 0, y: 0 }]));
  const repulsion = 4200;
  const springLength = 125;
  const springK = 0.035;
  const centerK = 0.015;
  const damping = 0.82;

  for (let iter = 0; iter < 120; iter++) {
    // Repulsion
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      const pa = pos.get(a.id)!;
      const va = vel.get(a.id)!;
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        const pb = pos.get(b.id)!;
        const vb = vel.get(b.id)!;
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        const distSq = dx * dx + dy * dy + 0.01;
        const dist = Math.sqrt(distSq);
        const f = Math.min(repulsion / distSq, 14);
        dx /= dist;
        dy /= dist;
        va.x += dx * f;
        va.y += dy * f;
        vb.x -= dx * f;
        vb.y -= dy * f;
      }
    }

    // Spring attraction along edges
    for (const e of edges) {
      const pa = pos.get(e.source);
      const pb = pos.get(e.target);
      const va = vel.get(e.source);
      const vb = vel.get(e.target);
      if (!pa || !pb || !va || !vb) continue;
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (dist - springLength) * springK * (e.kind === "link" ? 1.4 : 0.8);
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      va.x += fx;
      va.y += fy;
      vb.x -= fx;
      vb.y -= fy;
    }

    // Centering + integrate
    for (const node of nodes) {
      const p = pos.get(node.id)!;
      const v = vel.get(node.id)!;
      v.x = (v.x + (cx - p.x) * centerK) * damping;
      v.y = (v.y + (cy - p.y) * centerK) * damping;
      p.x = Math.max(48, Math.min(WIDTH - 48, p.x + v.x));
      p.y = Math.max(48, Math.min(HEIGHT - 48, p.y + v.y));
    }
  }

  return pos;
}

export function GraphClient() {
  const router = useRouter();
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const [includeJournal, setIncludeJournal] = useState(false);
  const [classFilter, setClassFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("");
  const [showTagEdges, setShowTagEdges] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [positions, setPositions] = useState<Map<number, Pos>>(new Map());
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Pos>({ x: 0, y: 0 });

  const svgRef = useRef<SVGSVGElement>(null);
  const dragNodeRef = useRef<number | null>(null);
  const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(null);

  const loadGraph = useCallback(async (withJournal: boolean, signal?: AbortSignal) => {
    setLoading(true);
    try {
      const url = withJournal ? "/api/graph?include_journal=1" : "/api/graph";
      const res = await fetch(url, { cache: "no-store", signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (signal?.aborted) return;
      setNodes(data.nodes ?? []);
      setEdges(data.edges ?? []);
      setAvailableTags(data.tags ?? []);
    } catch (e: any) {
      if (e?.name === "AbortError" || signal?.aborted) return;
      toast.error(`Failed to load knowledge graph: ${e?.message ?? "Error"}`);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadGraph(includeJournal, controller.signal);
    return () => controller.abort();
  }, [loadGraph, includeJournal]);

  const visibleNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((n) => {
      if (classFilter !== "all" && n.content_class !== classFilter) return false;
      if (tagFilter && !n.tags.includes(tagFilter)) return false;
      if (q && !n.title.toLowerCase().includes(q) && !String(n.id).includes(q)) return false;
      return true;
    });
  }, [nodes, classFilter, tagFilter, searchQuery]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(
    () =>
      edges.filter(
        (e) =>
          (showTagEdges || e.kind === "link") &&
          visibleNodeIds.has(e.source) &&
          visibleNodeIds.has(e.target)
      ),
    [edges, showTagEdges, visibleNodeIds]
  );

  useEffect(() => {
    setPositions(computeForceLayout(visibleNodes, visibleEdges));
  }, [visibleNodes, visibleEdges]);

  const degreeMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const e of visibleEdges) {
      map.set(e.source, (map.get(e.source) ?? 0) + 1);
      map.set(e.target, (map.get(e.target) ?? 0) + 1);
    }
    return map;
  }, [visibleEdges]);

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
    if (!selectedNode) return [];
    const byId = new Map(visibleNodes.map((n) => [n.id, n]));
    const out: Array<{ node: GraphNode; kind: "link" | "tag"; sharedTags?: string[] }> = [];
    const seen = new Set<number>();
    for (const e of visibleEdges) {
      const otherId = e.source === selectedNode.id ? e.target : e.target === selectedNode.id ? e.source : null;
      if (otherId == null || seen.has(otherId)) continue;
      const other = byId.get(otherId);
      if (!other) continue;
      seen.add(otherId);
      out.push({ node: other, kind: e.kind, sharedTags: e.sharedTags });
    }
    return out;
  }, [selectedNode, visibleNodes, visibleEdges]);

  const clientToSvg = (clientX: number, clientY: number): Pos => {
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
    const sx = rect.width ? ((clientX - rect.left) / rect.width) * WIDTH : 0;
    const sy = rect.height ? ((clientY - rect.top) / rect.height) * HEIGHT : 0;
    return {
      x: (sx - pan.x) / zoom,
      y: (sy - pan.y) / zoom,
    };
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((z) => Math.min(2.5, Math.max(0.4, Number((z + delta).toFixed(2)))));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [loading, visibleNodes.length]);

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragNodeRef.current != null) {
      const pt = clientToSvg(e.clientX, e.clientY);
      const id = dragNodeRef.current;
      setPositions((prev) => {
        const next = new Map(prev);
        next.set(id, pt);
        return next;
      });
    } else if (panStartRef.current) {
      const svg = svgRef.current;
      const ctm = svg && typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
      const scaleX = ctm && ctm.a ? 1 / ctm.a : 1;
      const scaleY = ctm && ctm.d ? 1 / ctm.d : 1;
      const dx = (e.clientX - panStartRef.current.clientX) * scaleX;
      const dy = (e.clientY - panStartRef.current.clientY) * scaleY;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
    }
  };

  const handleSvgPointerUp = () => {
    dragNodeRef.current = null;
    panStartRef.current = null;
  };

  return (
    <div className="h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <header className="h-14 px-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/80 backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="btn btn-sm inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
            Vault
          </button>
          <div className="flex items-center gap-2 font-bold text-sm tracking-wider uppercase">
            <Network className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            Knowledge Graph
          </div>
          <span className="text-xs text-[var(--text-secondary)]">
            {visibleNodes.length} nodes · {visibleEdges.length} edges
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]" aria-hidden />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter nodes or #id..."
              className="pl-7 pr-2.5 py-1 text-xs bg-[var(--bg-primary)] border border-[var(--border)] rounded-md outline-none focus:border-[var(--accent)] w-44"
            />
          </div>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter by content class"
            className="px-2 py-1 text-xs bg-[var(--bg-primary)] border border-[var(--border)] rounded-md outline-none cursor-pointer"
          >
            <option value="all">All classes</option>
            <option value="dictionary">Dictionary</option>
            <option value="note">Note</option>
            <option value="project">Project</option>
            {includeJournal && <option value="journal">Journal</option>}
          </select>

          <select
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            aria-label="Filter by tag"
            className="px-2 py-1 text-xs bg-[var(--bg-primary)] border border-[var(--border)] rounded-md outline-none cursor-pointer max-w-[150px]"
          >
            <option value="">All tags</option>
            {availableTags.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowTagEdges((v) => !v)}
            aria-pressed={showTagEdges}
            className={`btn btn-sm text-xs ${showTagEdges ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
            title="Show edges between files sharing tags"
          >
            {showTagEdges ? "Links + Tags" : "Links only"}
          </button>

          <button
            type="button"
            onClick={() => setIncludeJournal((v) => !v)}
            aria-pressed={includeJournal}
            className={`btn btn-sm text-xs inline-flex items-center gap-1 ${includeJournal ? "border-[var(--accent)] text-[var(--accent)]" : ""}`}
          >
            <CalendarDays className="w-3.5 h-3.5" aria-hidden />
            Journal
          </button>

          <div className="flex items-center border border-[var(--border)] rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))}
              className="p-1.5 hover:bg-[var(--bg-tertiary)]"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
              className="p-1.5 hover:bg-[var(--bg-tertiary)] border-x border-[var(--border)]"
              aria-label="Reset zoom"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
              className="p-1.5 hover:bg-[var(--bg-tertiary)]"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden />
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div className="flex-1 relative overflow-hidden">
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
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              className="w-full h-full select-none cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                if (e.target === svgRef.current) {
                  panStartRef.current = { clientX: e.clientX, clientY: e.clientY, panX: pan.x, panY: pan.y };
                }
              }}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={handleSvgPointerUp}
            >
              <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
                {visibleEdges.map((e, i) => {
                  const pa = positions.get(e.source);
                  const pb = positions.get(e.target);
                  if (!pa || !pb) return null;
                  const dimmed =
                    activeFocusId != null && e.source !== activeFocusId && e.target !== activeFocusId;
                  return (
                    <line
                      key={`${e.kind}-${e.source}-${e.target}-${i}`}
                      x1={pa.x}
                      y1={pa.y}
                      x2={pb.x}
                      y2={pb.y}
                      stroke={e.kind === "link" ? "#f59e0b" : "#64748b"}
                      strokeWidth={e.kind === "link" ? 1.8 : Math.min(1.5, 0.6 + e.weight * 0.3)}
                      strokeDasharray={e.kind === "tag" ? "4 3" : undefined}
                      opacity={dimmed ? 0.1 : e.kind === "link" ? 0.7 : 0.35}
                    />
                  );
                })}

                {visibleNodes.map((node) => {
                  const p = positions.get(node.id);
                  if (!p) return null;
                  const deg = degreeMap.get(node.id) ?? 0;
                  const r = Math.min(18, 7 + Math.sqrt(deg) * 2.5);
                  const isSelected = node.id === selectedId;
                  const dimmed = activeFocusId != null && !neighborIds.has(node.id);
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${p.x}, ${p.y})`}
                      opacity={dimmed ? 0.22 : 1}
                      className="cursor-pointer"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        dragNodeRef.current = node.id;
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(node.id);
                      }}
                      onMouseEnter={() => setHoveredId(node.id)}
                      onMouseLeave={() => setHoveredId((cur) => (cur === node.id ? null : cur))}
                    >
                      <circle
                        r={r}
                        fill={nodeColor(node.content_class)}
                        stroke={isSelected ? "#ffffff" : "var(--bg-primary)"}
                        strokeWidth={isSelected ? 2.5 : 1.5}
                      />
                      <text
                        y={r + 12}
                        textAnchor="middle"
                        className="fill-[var(--text-primary)] text-[10px] pointer-events-none"
                      >
                        {node.title.length > 24 ? node.title.slice(0, 22) + "…" : node.title}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {/* Legend */}
          <div className="absolute bottom-3 left-3 px-3 py-2 rounded-lg bg-[var(--bg-secondary)]/90 border border-[var(--border)] text-[11px] flex flex-wrap items-center gap-3 pointer-events-none">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b]" />Dictionary</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" />Note</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#fb7185]" />Project</span>
            {includeJournal && (
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-[#c084fc]" />Journal</span>
            )}
            <span className="text-[var(--text-secondary)]">· Solid = Backlink · Dashed = Shared Tag</span>
          </div>
        </div>

        {selectedNode && (
          <aside className="w-80 shrink-0 border-l border-[var(--border)] bg-[var(--bg-secondary)] p-4 overflow-y-auto space-y-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                  #{selectedNode.id} · {selectedNode.content_class ?? selectedNode.storage_type}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Close
                </button>
              </div>
              <h2 className="text-base font-bold leading-snug">{selectedNode.title}</h2>
              <p className="text-xs text-[var(--text-secondary)] break-all">{selectedNode.path}</p>
            </div>

            <button
              type="button"
              onClick={() => router.push(`/?file=${selectedNode.id}`)}
              className="btn btn-sm btn-primary w-full inline-flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden />
              Open in Vault
            </button>

            {selectedNode.tags.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Tags</div>
                <div className="flex flex-wrap gap-1">
                  {selectedNode.tags.map((t) => (
                    <span key={t} className="px-2 py-0.5 rounded bg-amber-accent/10 border border-amber-accent/20 text-[11px]">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Connections ({selectedConnections.length})
              </div>
              {selectedConnections.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)] italic">No visible connections.</p>
              ) : (
                <div className="space-y-1">
                  {selectedConnections.map(({ node, kind, sharedTags }) => (
                    <button
                      key={`${kind}-${node.id}`}
                      type="button"
                      onClick={() => setSelectedId(node.id)}
                      className="w-full text-left px-2.5 py-2 rounded-md border border-[var(--border)] hover:bg-[var(--accent-soft)] transition-colors"
                    >
                      <div className="text-xs font-medium truncate">{node.title}</div>
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        #{node.id} · {kind === "link" ? "backlink" : `tags: ${sharedTags?.join(", ")}`}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

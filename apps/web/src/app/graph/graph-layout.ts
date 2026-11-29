export interface GraphNode {
  id: number;
  title: string;
  path: string;
  project_id: number | null;
  storage_type: string;
  content_class: "dictionary" | "note" | "journal" | "project" | null;
  tags: string[];
  updated_at?: string;
}

export interface GraphEdge {
  source: number;
  target: number;
  kind: "link" | "tag" | "semantic";
  weight: number;
  sharedTags?: string[];
  similarity?: number;
  method?: "embedding" | "tfidf";
}

export interface Pos {
  x: number;
  y: number;
}

export type LayoutMode = "force" | "radial" | "cluster";

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export function nodeRadius(degree: number): number {
  return Math.min(20, 8 + Math.sqrt(Math.max(0, degree)) * 2.8);
}

function buildDegreeMap(nodes: GraphNode[], edges: GraphEdge[]): Map<number, number> {
  const deg = new Map<number, number>(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (deg.has(e.source)) deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
    if (deg.has(e.target)) deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
  }
  return deg;
}

function runCollisionPasses(
  ids: number[],
  pos: Map<number, Pos>,
  deg: Map<number, number>,
  passes = 10,
  minPad = 44
): void {
  if (ids.length < 2) return;
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < ids.length; i++) {
      const idA = ids[i];
      const pa = pos.get(idA)!;
      const rA = nodeRadius(deg.get(idA) ?? 0);
      for (let j = i + 1; j < ids.length; j++) {
        const idB = ids[j];
        const pb = pos.get(idB)!;
        const rB = nodeRadius(deg.get(idB) ?? 0);
        const minDist = rA + rB + minPad;
        let dx = pb.x - pa.x;
        let dy = pb.y - pa.y;
        let dist = Math.hypot(dx, dy);
        if (dist === 0) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        if (dist < minDist) {
          const push = (minDist - dist) * 0.5;
          const nx = (dx / dist) * push;
          const ny = (dy / dist) * push;
          pa.x -= nx;
          pa.y -= ny;
          pb.x += nx;
          pb.y += ny;
        }
      }
    }
  }
}

function placeRing(
  ids: number[],
  pos: Map<number, Pos>,
  startRadius: number,
  spacing = 82
): void {
  if (ids.length === 0) return;
  let idx = 0;
  let r = startRadius;
  while (idx < ids.length) {
    const cap = Math.max(6, Math.floor((2 * Math.PI * r) / spacing));
    const slice = ids.slice(idx, idx + cap);
    slice.forEach((id, k) => {
      const a = (2 * Math.PI * k) / slice.length - Math.PI / 2;
      pos.set(id, { x: r * Math.cos(a), y: r * Math.sin(a) });
    });
    idx += slice.length;
    r += 88;
  }
}

function computeForceLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  deg: Map<number, number>
): Map<number, Pos> {
  const pos = new Map<number, Pos>();
  if (nodes.length === 0) return pos;
  if (nodes.length === 1) {
    pos.set(nodes[0].id, { x: 0, y: 0 });
    return pos;
  }

  const connected = nodes.filter((n) => (deg.get(n.id) ?? 0) > 0);
  const orphans = nodes.filter((n) => (deg.get(n.id) ?? 0) === 0);

  if (connected.length === 0) {
    // Clean concentric rings for pure orphan sets
    orphans.forEach((n, i) => {
      if (i === 0 && orphans.length <= 6) {
        pos.set(n.id, { x: 0, y: 0 });
        return;
      }
      const r = 74 * Math.sqrt(i + 1);
      const a = i * GOLDEN_ANGLE;
      pos.set(n.id, { x: r * Math.cos(a), y: r * Math.sin(a) });
    });
    runCollisionPasses(orphans.map((n) => n.id), pos, deg, 10, 44);
    return pos;
  }

  // Golden-angle spiral initialization for connected component(s)
  connected.forEach((n, i) => {
    const r = 46 * Math.sqrt(i + 1);
    const a = i * GOLDEN_ANGLE;
    pos.set(n.id, { x: r * Math.cos(a), y: r * Math.sin(a) });
  });

  if (connected.length > 1) {
    const connectedIds = connected.map((n) => n.id);
    const vel = new Map<number, Pos>(connected.map((n) => [n.id, { x: 0, y: 0 }]));
    const repulsion = 5200;
    const springLength = 150;
    const springK = 0.035;
    const gravityK = 0.014;
    const damping = 0.82;

    for (let iter = 0; iter < 140; iter++) {
      for (let i = 0; i < connected.length; i++) {
        const a = connected[i];
        const pa = pos.get(a.id)!;
        const va = vel.get(a.id)!;
        for (let j = i + 1; j < connected.length; j++) {
          const b = connected[j];
          const pb = pos.get(b.id)!;
          const vb = vel.get(b.id)!;
          let dx = pa.x - pb.x;
          let dy = pa.y - pb.y;
          const distSq = dx * dx + dy * dy + 0.01;
          const dist = Math.sqrt(distSq);
          const f = Math.min(repulsion / distSq, 16);
          dx /= dist;
          dy /= dist;
          va.x += dx * f;
          va.y += dy * f;
          vb.x -= dx * f;
          vb.y -= dy * f;
        }
      }

      for (const e of edges) {
        const pa = pos.get(e.source);
        const pb = pos.get(e.target);
        const va = vel.get(e.source);
        const vb = vel.get(e.target);
        if (!pa || !pb || !va || !vb) continue;
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const dist = Math.hypot(dx, dy) || 1;
        const targetLen =
          e.kind === "link"
            ? springLength
            : e.kind === "semantic"
              ? springLength * 1.2
              : springLength * 1.15;
        const stiffness = e.kind === "link" ? 1.35 : e.kind === "semantic" ? 0.65 : 0.75;
        const degScale = Math.sqrt(Math.max(deg.get(e.source) ?? 1, deg.get(e.target) ?? 1, 1));
        const rawF = ((dist - targetLen) * springK * stiffness) / degScale;
        const f = Math.max(-22, Math.min(22, rawF));
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        va.x += fx;
        va.y += fy;
        vb.x -= fx;
        vb.y -= fy;
      }

      const maxStep = Math.max(2, 28 * (1 - iter / 140));
      for (const n of connected) {
        const p = pos.get(n.id)!;
        const v = vel.get(n.id)!;
        v.x = (v.x - p.x * gravityK) * damping;
        v.y = (v.y - p.y * gravityK) * damping;
        const speed = Math.hypot(v.x, v.y);
        if (speed > maxStep) {
          v.x = (v.x / speed) * maxStep;
          v.y = (v.y / speed) * maxStep;
        }
        const nx = p.x + v.x;
        const ny = p.y + v.y;
        p.x = Number.isFinite(nx) ? nx : 0;
        p.y = Number.isFinite(ny) ? ny : 0;
      }
    }

    runCollisionPasses(connectedIds, pos, deg, 10, 44);
  } else {
    pos.set(connected[0].id, { x: 0, y: 0 });
  }

  // Re-center connected core around (0, 0)
  let sumX = 0;
  let sumY = 0;
  for (const n of connected) {
    const p = pos.get(n.id)!;
    sumX += p.x;
    sumY += p.y;
  }
  const cx = sumX / connected.length;
  const cy = sumY / connected.length;
  let coreR = 0;
  for (const n of connected) {
    const p = pos.get(n.id)!;
    p.x -= cx;
    p.y -= cy;
    coreR = Math.max(coreR, Math.hypot(p.x, p.y));
  }

  if (orphans.length > 0) {
    placeRing(
      orphans.map((n) => n.id),
      pos,
      Math.max(coreR + 120, 180)
    );
  }

  return pos;
}

function computeRadialLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  deg: Map<number, number>,
  focusId?: number | null
): Map<number, Pos> {
  const pos = new Map<number, Pos>();
  if (nodes.length === 0) return pos;

  const nodeIds = new Set(nodes.map((n) => n.id));
  if (focusId != null && nodeIds.has(focusId)) {
    const adj = new Map<number, number[]>(nodes.map((n) => [n.id, []]));
    for (const e of edges) {
      adj.get(e.source)?.push(e.target);
      adj.get(e.target)?.push(e.source);
    }

    const dist = new Map<number, number>([[focusId, 0]]);
    const q: number[] = [focusId];
    for (let head = 0; head < q.length; head++) {
      const cur = q[head];
      const d = dist.get(cur)!;
      for (const nxt of adj.get(cur) ?? []) {
        if (!dist.has(nxt)) {
          dist.set(nxt, d + 1);
          q.push(nxt);
        }
      }
    }

    const hop1: number[] = [];
    const hop2: number[] = [];
    const rest: number[] = [];
    for (const n of nodes) {
      if (n.id === focusId) continue;
      const d = dist.get(n.id);
      if (d === 1) hop1.push(n.id);
      else if (d === 2) hop2.push(n.id);
      else rest.push(n.id);
    }

    pos.set(focusId, { x: 0, y: 0 });
    placeRing(hop1, pos, 170, 92);
    placeRing(hop2, pos, 320, 86);
    placeRing(rest, pos, 460, 82);
    runCollisionPasses(nodes.map((n) => n.id), pos, deg, 6, 40);
    return pos;
  }

  const sorted = [...nodes].sort(
    (a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || a.id - b.id
  );
  pos.set(sorted[0].id, { x: 0, y: 0 });
  placeRing(
    sorted.slice(1).map((n) => n.id),
    pos,
    170,
    88
  );
  runCollisionPasses(sorted.map((n) => n.id), pos, deg, 6, 40);
  return pos;
}

function computeClusterLayout(
  nodes: GraphNode[],
  deg: Map<number, number>
): Map<number, Pos> {
  const pos = new Map<number, Pos>();
  if (nodes.length === 0) return pos;

  const order = ["dictionary", "note", "project", "journal", "other"];
  const groups = new Map<string, GraphNode[]>();
  for (const n of nodes) {
    const k = n.content_class ?? "other";
    const arr = groups.get(k);
    if (arr) arr.push(n);
    else groups.set(k, [n]);
  }

  const activeGroups = order.filter((g) => (groups.get(g)?.length ?? 0) > 0);
  const centerR = activeGroups.length > 1 ? 260 : 0;

  activeGroups.forEach((gName, gIdx) => {
    const members = [...groups.get(gName)!].sort(
      (a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0) || a.id - b.id
    );
    const angle = (2 * Math.PI * gIdx) / activeGroups.length - Math.PI / 2;
    const gx = centerR * Math.cos(angle);
    const gy = centerR * Math.sin(angle);

    members.forEach((m, idx) => {
      const localR = idx === 0 ? 0 : 42 * Math.sqrt(idx + 0.5);
      const localA = idx * GOLDEN_ANGLE;
      pos.set(m.id, {
        x: gx + localR * Math.cos(localA),
        y: gy + localR * Math.sin(localA),
      });
    });
  });

  runCollisionPasses(nodes.map((n) => n.id), pos, deg, 10, 44);
  return pos;
}

export function computeGraphLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  mode: LayoutMode,
  focusId?: number | null
): Map<number, Pos> {
  const deg = buildDegreeMap(nodes, edges);
  if (mode === "radial") {
    return computeRadialLayout(nodes, edges, deg, focusId);
  }
  if (mode === "cluster") {
    return computeClusterLayout(nodes, deg);
  }
  return computeForceLayout(nodes, edges, deg);
}

export function computeFitTransform(
  positions: Map<number, Pos>,
  viewportW: number,
  viewportH: number,
  padding = 72
): { zoom: number; pan: Pos } {
  const w = Math.max(200, viewportW);
  const h = Math.max(200, viewportH);

  if (positions.size === 0) {
    return { zoom: 1, pan: { x: w / 2, y: h / 2 } };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of positions.values()) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const spanW = Math.max(maxX - minX + 90, 160);
  const spanH = Math.max(maxY - minY + 90, 160);

  const availW = Math.max(80, w - padding * 2);
  const availH = Math.max(80, h - padding * 2);
  const zoom = Math.max(0.08, Math.min(1.65, Number(Math.min(availW / spanW, availH / spanH).toFixed(3))));

  return {
    zoom,
    pan: {
      x: w / 2 - cx * zoom,
      y: h / 2 - cy * zoom,
    },
  };
}

export function edgeCurvePath(
  a: Pos,
  b: Pos,
  rTarget: number,
  curved = true
): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return "";

  const trimEnd = Math.min(rTarget + 5, Math.max(0, dist - 2));

  if (!curved) {
    const ux = dx / dist;
    const uy = dy / dist;
    const ex = b.x - ux * trimEnd;
    const ey = b.y - uy * trimEnd;
    return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }

  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const offset = Math.min(28, dist * 0.14);
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = mx + nx * offset;
  const cy = my + ny * offset;

  const tx = b.x - cx;
  const ty = b.y - cy;
  const tDist = Math.hypot(tx, ty) || 1;
  const ex = b.x - (tx / tDist) * trimEnd;
  const ey = b.y - (ty / tDist) * trimEnd;

  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

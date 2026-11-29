import { describe, it, expect } from "vitest";
import {
  computeFitTransform,
  computeGraphLayout,
  edgeCurvePath,
  type GraphEdge,
  type GraphNode,
} from "./graph-layout";

const sampleNodes: GraphNode[] = [
  { id: 1, title: "Hub", path: "/kb/dictionary/hub.md", project_id: null, storage_type: "local", content_class: "dictionary", tags: ["a"] },
  { id: 2, title: "Note One", path: "/kb/notes/one.md", project_id: null, storage_type: "local", content_class: "note", tags: ["a"] },
  { id: 3, title: "Note Two", path: "/kb/notes/two.md", project_id: null, storage_type: "local", content_class: "note", tags: [] },
  { id: 4, title: "Orphan Doc", path: "/kb/notes/orphan.md", project_id: null, storage_type: "local", content_class: "project", tags: [] },
];

const sampleEdges: GraphEdge[] = [
  { source: 2, target: 1, kind: "link", weight: 2 },
  { source: 3, target: 2, kind: "tag", weight: 1, sharedTags: ["t"] },
];

describe("graph-layout", () => {
  it("produces finite, non-overlapping positions across force, radial, and cluster modes", () => {
    for (const mode of ["force", "radial", "cluster"] as const) {
      const pos = computeGraphLayout(sampleNodes, sampleEdges, mode, mode === "radial" ? 1 : null);
      expect(pos.size).toBe(sampleNodes.length);
      for (const p of pos.values()) {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
      }
      // Radial places focusId at origin
      if (mode === "radial") {
        expect(pos.get(1)).toEqual({ x: 0, y: 0 });
      }
      // Every pair of nodes stays cleanly separated
      const pts = Array.from(pos.values());
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
          expect(d).toBeGreaterThan(25);
        }
      }
    }
  });

  it("computeFitTransform centers nodes inside viewport and edgeCurvePath outputs valid SVG path", () => {
    const pos = computeGraphLayout(sampleNodes, sampleEdges, "force");
    const fit = computeFitTransform(pos, 1000, 680);
    expect(fit.zoom).toBeGreaterThanOrEqual(0.25);
    expect(fit.zoom).toBeLessThanOrEqual(1.65);
    expect(Number.isFinite(fit.pan.x)).toBe(true);
    expect(Number.isFinite(fit.pan.y)).toBe(true);

    const d = edgeCurvePath(pos.get(2)!, pos.get(1)!, 12, true);
    expect(d.startsWith("M ")).toBe(true);
    expect(d).toContain(" Q ");
  });

  it("keeps dense 150-node ~1000-edge force layout finite, bounded, and cleanly framed", () => {
    const denseNodes: GraphNode[] = Array.from({ length: 150 }, (_, i) => ({
      id: i + 1,
      title: `Node ${i + 1}`,
      path: `/kb/notes/node-${i + 1}.md`,
      project_id: null,
      storage_type: "local",
      content_class: i % 3 === 0 ? "dictionary" : "note",
      tags: ["shared"],
    }));

    const denseEdges: GraphEdge[] = [];
    for (let i = 1; i <= 150; i++) {
      for (let step = 1; step <= 7; step++) {
        const target = ((i + step * 7 - 1) % 150) + 1;
        if (target !== i) {
          denseEdges.push({ source: i, target, kind: "link", weight: 2 });
        }
      }
    }
    expect(denseEdges.length).toBeGreaterThan(950);

    const pos = computeGraphLayout(denseNodes, denseEdges, "force");
    expect(pos.size).toBe(150);
    for (const p of pos.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Math.abs(p.x)).toBeLessThan(10000);
      expect(Math.abs(p.y)).toBeLessThan(10000);
    }

    const fit = computeFitTransform(pos, 1280, 720);
    expect(fit.zoom).toBeGreaterThanOrEqual(0.08);
    expect(fit.zoom).toBeLessThanOrEqual(1.65);
    expect(Number.isFinite(fit.pan.x)).toBe(true);
    expect(Number.isFinite(fit.pan.y)).toBe(true);
  });
});

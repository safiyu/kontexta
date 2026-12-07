"use client";

import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { MermaidViewer } from "./mermaid-viewer";

export type MarkdownWidth = "narrow" | "readable" | "full";

// Literal class strings so Tailwind can see them.
const WIDTH_CLASS: Record<MarkdownWidth, string> = {
  narrow: "max-w-[74ch]",
  readable: "max-w-[100ch]",
  full: "max-w-none",
};

interface MarkdownViewerProps {
  content: string;
  className?: string;
  width?: MarkdownWidth;
}

export interface MarkdownHeading {
  level: number;
  text: string;
  id: string;
}

interface HastNode {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

interface MdastNode {
  type?: string;
  depth?: number;
  value?: string;
  children?: MdastNode[];
}

function extractHastText(node: HastNode): string {
  if (node.type === "text" && typeof node.value === "string") return node.value;
  if (Array.isArray(node.children)) return node.children.map(extractHastText).join("");
  return "";
}

function extractMdastText(node: MdastNode): string {
  if ((node.type === "text" || node.type === "inlineCode") && typeof node.value === "string") {
    return node.value;
  }
  if (Array.isArray(node.children)) {
    return node.children.map(extractMdastText).join("");
  }
  return "";
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}_\s-]/gu, "")
    .replace(/\s+/g, "-");
}

export function createHeadingSlugger(): (text: string) => string {
  const counts = new Map<string, number>();
  return (text: string) => {
    const base = slugifyHeading(text);
    if (!base) return "";
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };
}

/**
 * Assigns deterministic heading IDs during the rehype AST pass so React
 * StrictMode double-renders cannot advance slug counters twice.
 */
function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const slug = createHeadingSlugger();
    const walk = (node: HastNode) => {
      if (node.type === "element" && typeof node.tagName === "string" && /^h[1-6]$/.test(node.tagName)) {
        const id = slug(extractHastText(node).trim());
        if (id) {
          node.properties = { ...(node.properties || {}), id };
        }
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) walk(child);
      }
    };
    walk(tree);
  };
}

const HEADING_PARSER = unified().use(remarkParse).use(remarkGfm).freeze();

export function extractMarkdownHeadings(content: string, maxDepth = 3): MarkdownHeading[] {
  if (!content) return [];
  const tree = HEADING_PARSER.parse(content) as MdastNode;
  const slug = createHeadingSlugger();
  const headings: MarkdownHeading[] = [];

  const walk = (node: MdastNode) => {
    if (node.type === "heading" && typeof node.depth === "number") {
      const text = extractMdastText(node).trim();
      // Always advance the slugger for h1-h6 so duplicate counters stay aligned with rehypeHeadingIds.
      const id = slug(text);
      if (node.depth <= maxDepth && text && id) {
        headings.push({ level: node.depth, text, id });
      }
      return;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child);
    }
  };

  walk(tree);
  return headings;
}

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS = [rehypeHeadingIds];

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ id, children }) => (
    <h1
      id={id}
      className="text-3xl font-extrabold mb-6 pb-3 border-b border-[var(--border)] text-[var(--prose-heading)] font-title tracking-tight scroll-mt-16"
    >
      {children}
    </h1>
  ),
  h2: ({ id, children }) => (
    <h2
      id={id}
      className="text-[var(--prose-heading)] text-2xl font-bold mb-3.5 mt-8 border-b border-[var(--border)] pb-2 scroll-mt-16"
    >
      {children}
    </h2>
  ),
  h3: ({ id, children }) => (
    <h3
      id={id}
      className="text-[var(--prose-heading-accent)] text-xl font-bold mb-2.5 mt-6 scroll-mt-16"
    >
      {children}
    </h3>
  ),
  h4: ({ id, children }) => (
    <h4
      id={id}
      className="text-[var(--prose-heading)] text-lg font-semibold mb-2 mt-4 scroll-mt-16"
    >
      {children}
    </h4>
  ),
  h5: ({ id, children }) => (
    <h5
      id={id}
      className="text-[var(--prose-heading)] text-base font-semibold mb-2 scroll-mt-16"
    >
      {children}
    </h5>
  ),
  h6: ({ id, children }) => (
    <h6
      id={id}
      className="text-[var(--text-secondary)] text-sm font-semibold mb-2 scroll-mt-16"
    >
      {children}
    </h6>
  ),
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-[var(--accent)]/50 bg-[var(--accent-soft)] px-5 py-3 rounded-r-lg my-6 text-[var(--text-secondary)] italic leading-relaxed">
      {children}
    </blockquote>
  ),
  strong: ({ children }) => (
    <strong className="font-bold text-[var(--prose-strong)]">
      {children}
    </strong>
  ),
  code: ({ className, children, ...props }: any) => {
    if (className === "language-mermaid") {
      return <MermaidViewer source={String(children).replace(/\n$/, "")} className="my-4" />;
    }
    return <code className={className} {...props}>{children}</code>;
  },
};

export const MarkdownViewer = memo(function MarkdownViewer({ content, className, width = "narrow" }: MarkdownViewerProps) {
  return (
    <div
      className={`prose dark:prose-invert ${WIDTH_CLASS[width]} mx-auto text-[var(--text-primary)] prose-p:leading-relaxed prose-pre:bg-[var(--bg-secondary)] prose-pre:border prose-pre:border-[var(--border)] prose-code:text-[var(--prose-heading-accent)] prose-a:text-[var(--accent)] prose-a:no-underline hover:prose-a:underline prose-th:border-[var(--border)] prose-td:border-[var(--border)] prose-hr:border-[var(--border)] ${className || ""}`}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});

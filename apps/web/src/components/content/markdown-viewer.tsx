"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ReactNode } from "react";
import { MermaidViewer } from "./mermaid-viewer";

interface MarkdownViewerProps {
  content: string;
  className?: string;
}

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return extractText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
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

export function MarkdownViewer({ content, className }: MarkdownViewerProps) {
  const slug = createHeadingSlugger();

  return (
    <div
      className={`prose dark:prose-invert max-w-[74ch] mx-auto text-[var(--text-primary)] prose-p:leading-relaxed prose-pre:bg-[var(--bg-secondary)] prose-pre:border prose-pre:border-[var(--border)] prose-code:text-[var(--prose-heading-accent)] prose-a:text-[var(--accent)] prose-a:no-underline hover:prose-a:underline prose-th:border-[var(--border)] prose-td:border-[var(--border)] prose-hr:border-[var(--border)] ${className || ""}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => {
            const id = slug(extractText(children));
            return (
              <h1
                id={id || undefined}
                className="text-3xl font-extrabold mb-6 pb-3 border-b border-[var(--border)] text-[var(--prose-heading)] font-title tracking-tight scroll-mt-16"
              >
                {children}
              </h1>
            );
          },
          h2: ({ children }) => {
            const id = slug(extractText(children));
            return (
              <h2
                id={id || undefined}
                className="text-[var(--prose-heading)] text-2xl font-bold mb-3.5 mt-8 border-b border-[var(--border)] pb-2 scroll-mt-16"
              >
                {children}
              </h2>
            );
          },
          h3: ({ children }) => {
            const id = slug(extractText(children));
            return (
              <h3
                id={id || undefined}
                className="text-[var(--prose-heading-accent)] text-xl font-bold mb-2.5 mt-6 scroll-mt-16"
              >
                {children}
              </h3>
            );
          },
          h4: ({ children }) => (
            <h4 className="text-[var(--prose-heading)] text-lg font-semibold mb-2 mt-4">
              {children}
            </h4>
          ),
          h5: ({ children }) => (
            <h5 className="text-[var(--prose-heading)] text-base font-semibold mb-2">
              {children}
            </h5>
          ),
          h6: ({ children }) => (
            <h6 className="text-[var(--text-secondary)] text-sm font-semibold mb-2">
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
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
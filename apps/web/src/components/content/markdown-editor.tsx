"use client";

import { useRef } from "react";
import { Bold, CheckSquare, Code, Heading2, Italic, Link2, List, Table } from "lucide-react";
import { MarkdownViewer } from "./markdown-viewer";

interface MarkdownEditorProps {
  content: string;
  onChange: (content: string) => void;
  viewMode?: "edit" | "split";
  onSave?: () => void;
}

export function MarkdownEditor({ content, onChange, viewMode = "edit", onSave }: MarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const wrapSelection = (before: string, after: string, placeholder: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    const next = content.slice(0, start) + before + selected + after + content.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const insertAtLineStart = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const lineStart = start === 0 ? 0 : content.lastIndexOf("\n", start - 1) + 1;
    const next = content.slice(0, lineStart) + prefix + content.slice(lineStart);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length);
    });
  };

  const insertBlock = (block: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const needsLeadingNewline = start > 0 && content[start - 1] !== "\n";
    const snippet = (needsLeadingNewline ? "\n\n" : "") + block;
    const next = content.slice(0, start) + snippet + content.slice(start);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      onSave?.();
    }
  };

  return (
    <div className="flex flex-col h-full bg-[var(--bg-primary)]">
      <div
        role="toolbar"
        aria-label="Markdown formatting"
        className="flex flex-wrap items-center gap-1 px-4 py-1.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 shrink-0"
      >
        <button
          type="button"
          onClick={() => insertAtLineStart("## ")}
          className="btn btn-icon-sm"
          title="Heading 2"
          aria-label="Insert heading"
        >
          <Heading2 className="w-3.5 h-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => wrapSelection("**", "**", "bold text")}
          className="btn btn-icon-sm"
          title="Bold"
          aria-label="Bold"
        >
          <Bold className="w-3.5 h-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => wrapSelection("*", "*", "italic text")}
          className="btn btn-icon-sm"
          title="Italic"
          aria-label="Italic"
        >
          <Italic className="w-3.5 h-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => wrapSelection("`", "`", "code")}
          className="btn btn-icon-sm"
          title="Inline code"
          aria-label="Inline code"
        >
          <Code className="w-3.5 h-3.5" aria-hidden />
        </button>
        <span className="w-px h-4 bg-[var(--border)] mx-1" aria-hidden />
        <button
          type="button"
          onClick={() => insertAtLineStart("- ")}
          className="btn btn-icon-sm"
          title="Bullet list"
          aria-label="Bullet list"
        >
          <List className="w-3.5 h-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => insertAtLineStart("- [ ] ")}
          className="btn btn-icon-sm"
          title="Checklist item"
          aria-label="Checklist"
        >
          <CheckSquare className="w-3.5 h-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => wrapSelection("[", "](https://)", "link text")}
          className="btn btn-icon-sm"
          title="Link"
          aria-label="Insert link"
        >
          <Link2 className="w-3.5 h-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => insertBlock("| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |\n")}
          className="btn btn-icon-sm"
          title="Insert table"
          aria-label="Insert table"
        >
          <Table className="w-3.5 h-3.5" aria-hidden />
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className={`${
            viewMode === "split" ? "lg:w-1/2 border-b lg:border-b-0 lg:border-r border-[var(--border)]" : "w-full"
          } flex-1 h-full p-6 sm:p-8 bg-transparent border-none outline-none resize-none font-mono text-[14px] text-[var(--text-primary)] leading-relaxed overflow-y-auto scrollbar-thin`}
          placeholder="Start typing your markdown..."
          spellCheck={false}
        />
        {viewMode === "split" && (
          <div className="lg:w-1/2 flex-1 h-full overflow-y-auto bg-[var(--bg-secondary)]/20 p-6 sm:p-8 scrollbar-thin">
            <MarkdownViewer content={content} />
          </div>
        )}
      </div>
    </div>
  );
}

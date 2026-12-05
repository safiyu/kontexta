"use client";

import { Search, X } from "lucide-react";

interface FileListFilterProps {
  value: string;
  onChange: (next: string) => void;
}

export function FileListFilter({ value, onChange }: FileListFilterProps) {
  return (
    <div className="relative px-2 py-1.5 border-b border-[var(--border)] bg-[var(--bg-primary)]">
      <Search
        className="w-3.5 h-3.5 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] pointer-events-none"
        aria-hidden
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Filter files or #id..."
        aria-label="Filter files"
        className="w-full pl-7 pr-6 py-1 text-xs bg-[var(--bg-secondary)]/60 border border-[var(--border)] rounded-md text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)] transition-colors"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear filter"
          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
        >
          <X className="w-3.5 h-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

export default function Loading() {
  return (
    <div
      className="min-h-screen flex flex-col items-center justify-center gap-3 px-4"
      style={{ backgroundColor: "var(--bg-primary)", color: "var(--text-secondary)" }}
      role="status"
      aria-live="polite"
    >
      <div
        className="w-8 h-8 rounded-full border-2 border-t-transparent animate-spin"
        style={{ borderColor: "var(--accent)", borderTopColor: "transparent" }}
      />
      <span className="text-xs font-mono uppercase tracking-[0.14em]">
        Loading workspace...
      </span>
    </div>
  );
}

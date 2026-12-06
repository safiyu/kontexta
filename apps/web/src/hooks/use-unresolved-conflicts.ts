"use client";

import { useEffect, useState } from "react";

export function useUnresolvedConflicts(): number {
  const [unresolvedCount, setUnresolvedCount] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const fetchUnresolved = async () => {
      try {
        const res = await fetch("/api/conflicts?count=1", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled && typeof data?.count === "number") {
            setUnresolvedCount(data.count);
          }
        }
      } catch {
        // Ignore network / abort errors
      }
    };

    void fetchUnresolved();

    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchUnresolved();
    }, 60_000);

    const handleChanged = () => {
      void fetchUnresolved();
    };
    const handleBadges = (e: Event) => {
      const n = (e as CustomEvent<{ unresolved_conflicts?: number }>).detail?.unresolved_conflicts;
      if (!cancelled && typeof n === "number") setUnresolvedCount(n);
    };
    const handleVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        void fetchUnresolved();
      }
    };

    window.addEventListener("kontexta:conflicts-changed", handleChanged);
    window.addEventListener("kontexta:badges", handleBadges);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("kontexta:conflicts-changed", handleChanged);
      window.removeEventListener("kontexta:badges", handleBadges);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, []);

  return unresolvedCount;
}

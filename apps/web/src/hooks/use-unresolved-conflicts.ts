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
    }, 15_000);

    const handleChanged = () => {
      void fetchUnresolved();
    };
    const handleVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        void fetchUnresolved();
      }
    };

    window.addEventListener("kontexta:conflicts-changed", handleChanged);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("kontexta:conflicts-changed", handleChanged);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, []);

  return unresolvedCount;
}

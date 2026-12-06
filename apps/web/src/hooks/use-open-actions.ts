"use client";

import { useEffect, useState } from "react";

/**
 * Poll `/api/actions?count=1` and listen for `kontexta:actions-changed` events
 * so workspace shells can pass the live open count badge into `<AppRail />`.
 */
export function useOpenActionsCount(): number {
  const [openTotal, setOpenTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const fetchCount = async () => {
      try {
        const res = await fetch("/api/actions?count=1", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled && typeof data?.open_total === "number") {
            setOpenTotal(data.open_total);
          }
        }
      } catch {
        // Ignore network / abort errors
      }
    };

    void fetchCount();

    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void fetchCount();
    }, 60_000);

    const handleChanged = () => {
      void fetchCount();
    };
    const handleBadges = (e: Event) => {
      const n = (e as CustomEvent<{ open_actions?: number }>).detail?.open_actions;
      if (!cancelled && typeof n === "number") setOpenTotal(n);
    };
    const handleVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        void fetchCount();
      }
    };

    window.addEventListener("kontexta:actions-changed", handleChanged);
    window.addEventListener("kontexta:badges", handleBadges);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("kontexta:actions-changed", handleChanged);
      window.removeEventListener("kontexta:badges", handleBadges);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, []);

  return openTotal;
}

"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  BookOpen,
  Brain,
  CalendarDays,
  GitMerge,
  ListChecks,
  Lock,
  Moon,
  Network,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";

export interface AppRailProps {
  unresolvedConflicts?: number;
  openActionsCount?: number;
  onConfigure?: () => void;
  onLock?: () => void;
}

interface RailEntry {
  id: string;
  label: string;
  href: string;
  icon: ReactNode;
  badge?: number;
  badgeTone?: "danger" | "accent";
}

export function AppRail({
  unresolvedConflicts = 0,
  openActionsCount = 0,
  onConfigure,
  onLock,
}: AppRailProps) {
  const [mounted, setMounted] = useState(false);

  let router: ReturnType<typeof useRouter> | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    router = useRouter();
  } catch {
    // Fallback when router context is unavailable in unit tests
  }

  let pathname = "";
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    pathname = (typeof usePathname === "function" ? usePathname() : null) ?? "";
  } catch {
    if (typeof window !== "undefined") {
      pathname = window.location.pathname || "";
    }
  }

  let theme: string | undefined;
  let resolvedTheme: string | undefined;
  let setTheme: ((t: string) => void) | undefined;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const t = useTheme();
    theme = t.theme;
    resolvedTheme = t.resolvedTheme;
    setTheme = t.setTheme;
  } catch {
    // ThemeProvider unavailable in isolated tests
  }
  const isLight = (resolvedTheme ?? theme) === "light";

  useEffect(() => {
    setMounted(true);
  }, []);

  const navigate = (href: string) => {
    try {
      if (router) {
        router.push(href);
      } else if (typeof window !== "undefined") {
        window.location.href = href;
      }
    } catch {}
  };

  const handleLock = async () => {
    if (onLock) {
      onLock();
      return;
    }
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    navigate("/login");
  };

  const workspaceItems: RailEntry[] = [
    { id: "vault", label: "Vault", href: "/", icon: <BookOpen className="w-[18px] h-[18px]" aria-hidden /> },
    {
      id: "actions",
      label: "Actions & Questions",
      href: "/actions",
      icon: <ListChecks className="w-[18px] h-[18px]" aria-hidden />,
      badge: openActionsCount > 0 ? openActionsCount : undefined,
      badgeTone: "accent",
    },
    { id: "graph", label: "Knowledge Graph", href: "/graph", icon: <Network className="w-[18px] h-[18px]" aria-hidden /> },
    { id: "calendar", label: "Calendar", href: "/calendar", icon: <CalendarDays className="w-[18px] h-[18px]" aria-hidden /> },
  ];

  const healthItems: RailEntry[] = [
    { id: "hygiene", label: "Knowledge Hygiene", href: "/hygiene", icon: <Sparkles className="w-[18px] h-[18px]" aria-hidden /> },
    {
      id: "conflicts",
      label: "Conflicts",
      href: "/conflicts",
      icon: <GitMerge className="w-[18px] h-[18px]" aria-hidden />,
      badge: unresolvedConflicts > 0 ? unresolvedConflicts : undefined,
    },
    { id: "brain", label: "Brain & Sync", href: "/brain", icon: <Brain className="w-[18px] h-[18px]" aria-hidden /> },
  ];

  const renderNavBtn = (item: RailEntry) => {
    const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
    const titleText = item.badge
      ? `${item.label} (${item.badge} ${item.badgeTone === "accent" ? "open" : "unresolved"})`
      : item.label;
    const badgeClass =
      item.badgeTone === "accent"
        ? "bg-[var(--accent)] text-white dark:text-[#090D16]"
        : "bg-[var(--danger)] text-white";
    const badgeLabel = item.badge && item.badge > 99 ? "99+" : item.badge;
    return (
      <button
        key={item.id}
        type="button"
        onMouseEnter={() => { try { router?.prefetch?.(item.href); } catch {} }}
        onFocus={() => { try { router?.prefetch?.(item.href); } catch {} }}
        onClick={() => navigate(item.href)}
        aria-label={item.label}
        aria-current={active ? "page" : undefined}
        title={titleText}
        data-testid={`app-rail-${item.id}`}
        className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-150 group ${
          active
            ? "bg-[var(--accent)] text-white dark:text-[#090D16] shadow-sm"
            : "text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)]"
        }`}
      >
        {active && (
          <span className="absolute -left-2 top-2 bottom-2 w-1 rounded-r-full bg-[var(--accent)] bp-keep-round" />
        )}
        {item.icon}
        {Boolean(item.badge) && (
          <span
            data-testid={`app-rail-badge-${item.id}`}
            className={`absolute -top-1 -right-1 flex h-4 min-w-4 px-1 items-center justify-center rounded-full ${badgeClass} text-[10px] font-bold leading-none shadow-sm bp-keep-round`}
          >
            {badgeLabel}
          </span>
        )}
      </button>
    );
  };

  return (
    <nav
      aria-label="Primary navigation"
      className="hidden lg:flex sticky top-14 h-[calc(100vh-3.5rem)] w-14 shrink-0 bg-[var(--bg-secondary)]/90 border-r border-[var(--border)] flex-col items-center py-3 gap-1.5 z-40 select-none"
    >
      <div className="flex flex-col items-center gap-1.5">
        {workspaceItems.map(renderNavBtn)}
      </div>

      <div className="w-6 h-px bg-[var(--border)] my-1.5" aria-hidden />

      <div className="flex flex-col items-center gap-1.5">
        {healthItems.map(renderNavBtn)}
      </div>

      <div className="flex-1" />

      <div className="w-6 h-px bg-[var(--border)] my-1" aria-hidden />

      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => (onConfigure ? onConfigure() : navigate("/?configure=1"))}
          aria-label="Configure Kontexta"
          title="Configure Kontexta"
          data-testid="app-rail-configure"
          className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] transition-colors"
        >
          <Settings className="w-[18px] h-[18px]" aria-hidden />
        </button>

        {mounted && setTheme && (
          <button
            type="button"
            onClick={() => setTheme(isLight ? "dark" : "light")}
            aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
            title={isLight ? "Theme: light — click for dark mode" : "Theme: dark — click for light mode"}
            data-testid="app-rail-theme"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--accent-soft)] hover:text-[var(--text-primary)] transition-colors"
          >
            {isLight ? (
              <Sun className="w-[18px] h-[18px]" aria-hidden />
            ) : (
              <Moon className="w-[18px] h-[18px]" aria-hidden />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleLock()}
          aria-label="Lock Kontexta"
          title="Lock Kontexta"
          data-testid="app-rail-lock"
          className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] transition-colors"
        >
          <Lock className="w-[18px] h-[18px]" aria-hidden />
        </button>
      </div>
    </nav>
  );
}

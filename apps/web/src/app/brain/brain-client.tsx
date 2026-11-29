"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Brain, Check, Copy, Laptop, ShieldAlert, Unplug, Wifi, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { AppRail } from "@/components/layout/app-rail";

interface Machine {
  machine_id: string;
  hostname: string | null;
  last_seen_at: number;
  acked_seq: number;
}

interface BrainStatus {
  connected: boolean;
  name: string | null;
  remote: string | null;
  shareId: string | null;
  machines: Machine[] | null;
  remoteReachable: boolean | null;
  pending: number;
  skipped: number;
  cursor: number;
}

const SAVE_WARNING = "Save this share id somewhere safe. Anyone who has it can join this brain, and Kontexta cannot recover it for you.";

export function BrainClient() {
  const router = useRouter();
  const [status, setStatus] = useState<BrainStatus | null>(null);
  const [mode, setMode] = useState<"join" | "create">("join");
  const [url, setUrl] = useState("");
  const [shareId, setShareId] = useState("");
  const [name, setName] = useState("");
  const [enrollSecret, setEnrollSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [createdShareId, setCreatedShareId] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [revealPassword, setRevealPassword] = useState("");
  const [revealed, setRevealed] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/brain", { cache: "no-store" });
      if (res.ok) setStatus((await res.json()) as BrainStatus);
    } catch {}
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const connect = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/brain", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, create: mode === "create", shareId: mode === "join" ? shareId : undefined, name, enrollSecret }),
      });
      const data = (await res.json()) as { error?: string; shareId?: string; created?: boolean; name?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to connect");
      if (data.created && data.shareId) setCreatedShareId(data.shareId);
      toast.success(data.created ? `Created brain "${data.name}"` : `Joined brain "${data.name}"`);
      setShareId("");
      setEnrollSecret("");
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Failed to connect");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setConfirmDisconnect(false);
    await fetch("/api/brain", { method: "DELETE" });
    setCreatedShareId(null);
    setRevealed(null);
    await load();
  };

  const removeMachine = async (id: string) => {
    const res = await fetch(`/api/brain/machines/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) toast.success("Machine removed");
    else toast.error("Could not remove that machine");
    await load();
  };

  const reveal = async () => {
    const res = await fetch("/api/brain/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: revealPassword }),
    });
    const data = (await res.json()) as { shareId?: string; error?: string };
    if (!res.ok) toast.error(data.error ?? "Could not show the share id");
    else setRevealed(data.shareId ?? null);
    setRevealPassword("");
  };

  const statusBadge = status?.connected ? (
    status.remoteReachable === false ? (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/30 bp-keep-round">
        <WifiOff className="w-3 h-3" aria-hidden />
        Relay unreachable
      </span>
    ) : (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 bp-keep-round">
        <Wifi className="w-3 h-3" aria-hidden />
        Connected
      </span>
    )
  ) : (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--bg-tertiary)] text-[var(--text-secondary)] border border-[var(--border)] bp-keep-round">
      Local only
    </span>
  );

  return (
    <div className="h-screen overflow-hidden flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-30 h-14 bg-[var(--bg-secondary)]/85 backdrop-blur-xl border-b border-[var(--border)] flex items-center justify-between px-4 sm:px-6 gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="btn btn-sm btn-outline inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
            Vault
          </button>
          <div className="flex items-center gap-2 font-bold text-sm tracking-wide">
            <Brain className="w-4 h-4 text-[var(--accent)]" aria-hidden />
            <span>Brain &amp; Relay Sync</span>
          </div>
          {statusBadge}
        </div>
      </header>

      <div className="flex-1 flex min-h-0">
        <AppRail />

        <main className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-6 py-8 space-y-6">
            <section className="space-y-1">
              <h1 className="text-2xl font-bold tracking-tight font-title">Brain Sync</h1>
              <p className="text-sm text-[var(--text-secondary)]">
                Your context lives on this machine. Connect it to a brain on a relay to keep a durable copy and sync across your other devices.
              </p>
            </section>

            {createdShareId && (
              <section
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-soft)] p-5 space-y-3"
                role="alert"
              >
                <div className="flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="text-xs font-bold uppercase tracking-wider text-[var(--accent)]">
                      Your new Share ID
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 font-mono text-sm sm:text-base bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg px-3 py-2 select-all break-all">
                        {createdShareId}
                      </code>
                      <button
                        type="button"
                        className="btn btn-md btn-outline shrink-0"
                        onClick={() => void copyValue("created", createdShareId)}
                      >
                        {copiedKey === "created" ? <Check className="w-4 h-4" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}
                        {copiedKey === "created" ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{SAVE_WARNING}</p>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => setCreatedShareId(null)}
                    >
                      I saved it
                    </button>
                  </div>
                </div>
              </section>
            )}

            {status?.connected ? (
              <div className="space-y-6">
                <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 p-5 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="text-lg font-semibold text-[var(--text-primary)]">{status.name || "Connected Brain"}</div>
                      <div className="text-sm text-[var(--text-secondary)] truncate">
                        {status.remote}
                        {status.remoteReachable === false ? " (unreachable)" : ""}
                      </div>
                      {status.shareId && (
                        <div className="text-xs font-mono text-[var(--text-secondary)]">
                          share id: {status.shareId}
                        </div>
                      )}
                    </div>
                    {statusBadge}
                  </div>
                  <div className="grid grid-cols-3 gap-3 pt-2 border-t border-[var(--border)]">
                    <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] px-3 py-2">
                      <div className="text-[11px] text-[var(--text-secondary)]">Pending</div>
                      <div className="text-base font-bold font-mono">{status.pending}</div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] px-3 py-2">
                      <div className="text-[11px] text-[var(--text-secondary)]">Skipped</div>
                      <div className="text-base font-bold font-mono">{status.skipped}</div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border)] px-3 py-2">
                      <div className="text-[11px] text-[var(--text-secondary)]">Cursor</div>
                      <div className="text-base font-bold font-mono">{status.cursor}</div>
                    </div>
                  </div>
                </section>

                <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <Laptop className="w-4 h-4 text-[var(--accent)]" aria-hidden />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                      Machines
                    </h2>
                  </div>
                  {(status.machines ?? []).length === 0 ? (
                    <p className="text-sm text-[var(--text-secondary)]">No other machines enrolled yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-[var(--border)] text-left text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                            <th className="py-2 pr-3 font-semibold">Machine ID</th>
                            <th className="py-2 pr-3 font-semibold">Hostname</th>
                            <th className="py-2 pr-3 font-semibold">Last Seen</th>
                            <th className="py-2 text-right font-semibold">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(status.machines ?? []).map((m) => (
                            <tr key={m.machine_id} className="border-b border-[var(--border)] last:border-0">
                              <td className="py-2.5 pr-3 font-mono text-xs">{m.machine_id}</td>
                              <td className="py-2.5 pr-3">{m.hostname ?? "-"}</td>
                              <td className="py-2.5 pr-3 text-xs text-[var(--text-secondary)]">
                                {new Date(m.last_seen_at).toLocaleString()}
                              </td>
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-destructive"
                                  onClick={() => void removeMachine(m.machine_id)}
                                >
                                  Remove
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 p-5 space-y-3">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                    Share ID
                  </h2>
                  {revealed ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <code className="flex-1 font-mono text-sm bg-[var(--bg-primary)] border border-[var(--border)] rounded-lg px-3 py-2 select-all break-all">
                          {revealed}
                        </code>
                        <button
                          type="button"
                          className="btn btn-md btn-outline shrink-0"
                          onClick={() => void copyValue("revealed", revealed)}
                        >
                          {copiedKey === "revealed" ? <Check className="w-4 h-4" aria-hidden /> : <Copy className="w-4 h-4" aria-hidden />}
                          {copiedKey === "revealed" ? "Copied" : "Copy"}
                        </button>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">{SAVE_WARNING}</p>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="password"
                        className="input flex-1 min-w-[200px]"
                        placeholder="Enter master password to reveal"
                        value={revealPassword}
                        onChange={(e) => setRevealPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-md btn-outline"
                        onClick={() => void reveal()}
                      >
                        Show share id
                      </button>
                    </div>
                  )}
                </section>

                <div className="flex justify-end">
                  <button
                    type="button"
                    className="btn btn-md btn-outline btn-destructive inline-flex items-center gap-1.5"
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    <Unplug className="w-4 h-4" aria-hidden />
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <section className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/60 p-6 space-y-5">
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMode("join")}
                    aria-pressed={mode === "join"}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      mode === "join"
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                        : "border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="text-sm font-semibold">Join with a share id</div>
                    <div className="text-xs opacity-80 mt-0.5">Connect this machine to an existing brain</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("create")}
                    aria-pressed={mode === "create"}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      mode === "create"
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                        : "border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="text-sm font-semibold">Create a new brain</div>
                    <div className="text-xs opacity-80 mt-0.5">Initialize a synced vault on your relay</div>
                  </button>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                      Relay URL
                    </label>
                    <input
                      className="input w-full"
                      placeholder="https://relay.example.com"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </div>
                  {mode === "join" ? (
                    <div>
                      <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                        Share ID
                      </label>
                      <input
                        className="input w-full font-mono"
                        placeholder="Paste your share id"
                        value={shareId}
                        onChange={(e) => setShareId(e.target.value)}
                      />
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                          Brain name (optional)
                        </label>
                        <input
                          className="input w-full"
                          placeholder="e.g. Work Vault"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                          Relay enrollment secret
                        </label>
                        <input
                          type="password"
                          className="input w-full"
                          placeholder="Relay enrollment secret"
                          value={enrollSecret}
                          onChange={(e) => setEnrollSecret(e.target.value)}
                        />
                      </div>
                    </>
                  )}
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    className="btn btn-md btn-primary"
                    disabled={busy || !url || (mode === "join" && !shareId)}
                    onClick={() => void connect()}
                  >
                    {busy ? "Connecting..." : mode === "create" ? "Create brain" : "Join brain"}
                  </button>
                </div>
              </section>
            )}

            <ConfirmDialog
              open={confirmDisconnect}
              title="Disconnect from this brain?"
              message="Syncing stops. Everything stays on this machine, and you can reconnect with the same share id."
              confirmLabel="Disconnect"
              onConfirm={() => void disconnect()}
              onClose={() => setConfirmDisconnect(false)}
            />
          </div>
        </main>
      </div>
    </div>
  );
}

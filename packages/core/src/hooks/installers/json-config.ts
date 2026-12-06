import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, realpathSync, statSync, chmodSync, lstatSync, readlinkSync } from "node:fs";
import { dirname, resolve, isAbsolute } from "node:path";
import { stagedEmitterPath } from "../stage.js";
import type { InstallCtx } from "./types.js";

export const OWNED_MARK = "hooks/emit.mjs";

export class MalformedConfigError extends Error {
  constructor(public path: string, cause: unknown) {
    super(`${path} is not valid JSON (${cause instanceof Error ? cause.message : String(cause)}); refusing to overwrite it`);
  }
}

const q = (s: string) => `"${s.replace(/(["$`])/g, "\\$1")}"`;

export const hostDirOf = (ctx: InstallCtx): string => ctx.hostDataDir ?? ctx.dataDir;

// GUI-launched agents (Cursor, Windsurf, VS Code) often lack the user's shell PATH, so bake the absolute node path; host installs from a container can only use the host's own `node`.
export const nodeCmdOf = (ctx: InstallCtx): string => ctx.nodeCmd ?? (ctx.hostDataDir ? "node" : process.execPath);

export function emitCommand(ctx: InstallCtx, agent: string, event?: string): string {
  const nc = nodeCmdOf(ctx);
  const node = nc === "node" ? "node" : q(nc);
  const parts = [node, q(stagedEmitterPath(hostDirOf(ctx))), "--agent", agent, "--data-dir", q(hostDirOf(ctx))];
  if (event) parts.push("--event", event);
  return parts.join(" ");
}

// PowerShell twin of emitCommand: single quotes keep `$` and spaces literal, and an embedded quote is doubled.
const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;
export function psEmitCommand(ctx: InstallCtx, agent: string, event?: string): string {
  const nc = nodeCmdOf(ctx);
  const parts = [nc === "node" ? "node" : `& ${psq(nc)}`, psq(stagedEmitterPath(hostDirOf(ctx))), "--agent", agent, "--data-dir", psq(hostDirOf(ctx))];
  if (event) parts.push("--event", event);
  return parts.join(" ");
}

export function isOwned(command: unknown): boolean {
  return typeof command === "string" && (/hooks[\\/]emit\.mjs/).test(command);
}

/**
 * Strips `//` line comments, `/* ... *\/` block comments, and trailing commas before
 * `}` or `]` outside string literals so JSONC config files parse cleanly via `JSON.parse`.
 */
export function stripJsonc(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  const n = input.length;

  for (let i = 0; i < n; i++) {
    const ch = input[i];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < n && input[i] !== "\n" && input[i] !== "\r") i++;
      if (i < n) out += input[i];
      continue;
    }

    if (ch === "/" && input[i + 1] === "*") {
      const closeIdx = input.indexOf("*/", i + 2);
      if (closeIdx === -1) {
        // Leave unclosed block comment intact so JSON.parse still rejects it cleanly
        out += input.slice(i);
        break;
      }
      i = closeIdx + 1;
      continue;
    }

    if (ch === ",") {
      // Look ahead past whitespace and any comments for a closing } or ]
      let j = i + 1;
      let validLookahead = true;
      while (j < n) {
        const next = input[j];
        if (next === " " || next === "\t" || next === "\r" || next === "\n") {
          j++;
        } else if (next === "/" && input[j + 1] === "/") {
          j += 2;
          while (j < n && input[j] !== "\n" && input[j] !== "\r") j++;
        } else if (next === "/" && input[j + 1] === "*") {
          const closeIdx = input.indexOf("*/", j + 2);
          if (closeIdx === -1) {
            validLookahead = false;
            break;
          }
          j = closeIdx + 2;
        } else {
          break;
        }
      }
      if (validLookahead && j < n && (input[j] === "}" || input[j] === "]")) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

export function readJsonConfig(path: string, opts?: { allowComments?: boolean }): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  const text = opts?.allowComments ? stripJsonc(raw) : raw;
  if (text.trim() === "") return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("top level is not an object");
    return v as Record<string, unknown>;
  } catch (e) {
    throw new MalformedConfigError(path, e);
  }
}

// A symlink whose target does not exist yet (dotfile managers): write the target so the link survives.
function danglingLinkTarget(path: string): string | null {
  try {
    if (!lstatSync(path).isSymbolicLink()) return null;
    const t = readlinkSync(path);
    return isAbsolute(t) ? t : resolve(dirname(path), t);
  } catch { return null; }
}

// Atomic write that goes through symlinks (dotfile managers) and keeps the target's mode: replacing the path itself would break the link and can widen a 0600 file.
export function writeTextConfig(path: string, next: string, dryRun = false): boolean {
  const exists = existsSync(path);
  if (exists && readFileSync(path, "utf8") === next) return false;
  if (dryRun) return true;
  const real = exists ? realpathSync(path) : danglingLinkTarget(path) ?? path;
  const mode = exists ? statSync(real).mode & 0o777 : 0o644;
  mkdirSync(dirname(real), { recursive: true });
  const tmp = `${real}.${process.pid}.tmp`;
  writeFileSync(tmp, next, { encoding: "utf8", mode });
  chmodSync(tmp, mode);
  renameSync(tmp, real);
  return true;
}

export function writeJsonConfig(path: string, value: unknown, dryRun = false): boolean {
  const next = JSON.stringify(value, null, 2) + "\n";
  const current = existsSync(path) ? readFileSync(path, "utf8") : null;
  let same = false;
  if (current !== null) { try { same = JSON.stringify(JSON.parse(current)) === JSON.stringify(value); } catch { /* empty or unparsable → rewrite */ } }
  if (same) return false;
  return writeTextConfig(path, next, dryRun);
}

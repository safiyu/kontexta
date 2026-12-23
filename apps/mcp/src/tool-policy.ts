import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "kxta-core";

export interface ToolPolicy {
  deny_tools: string[];
  allow_tools: string[];
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Case-sensitive exact tool-name match supporting `*` wildcards (zero ReDoS risk). */
export function matchesToolPattern(toolName: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  const regexSrc = "^" + trimmed.split("*").map(escapeRegExp).join(".*") + "$";
  return new RegExp(regexSrc).test(toolName);
}

function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseStringArrayField(obj: Record<string, unknown>, key: string, source: string): string[] {
  const val = obj[key];
  if (val === undefined) return [];
  if (!Array.isArray(val) || !val.every((item) => typeof item === "string")) {
    throw new Error(`Invalid tool policy in ${source}: "${key}" must be an array of strings`);
  }
  return val.map((s) => s.trim()).filter(Boolean);
}

function readPolicyFile(filePath: string, required: boolean): ToolPolicy | null {
  let isLink = false;
  try {
    isLink = lstatSync(filePath).isSymbolicLink();
  } catch (e: any) {
    if (e?.code === "ENOENT") {
      if (required) {
        throw new Error(`Tool policy file not found: ${filePath}`);
      }
      return null;
    }
    throw new Error(`Cannot inspect tool policy file ${filePath}: ${e?.message ?? e}`);
  }
  if (isLink) {
    throw new Error(`Refusing to read tool policy through symlink: ${filePath}`);
  }
  if (!existsSync(filePath)) {
    if (required) {
      throw new Error(`Tool policy file not found: ${filePath}`);
    }
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (e: any) {
    throw new Error(`Invalid JSON in tool policy file ${filePath}: ${e?.message ?? e}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid tool policy in ${filePath}: expected a JSON object`);
  }
  const obj = parsed as Record<string, unknown>;
  return {
    deny_tools: parseStringArrayField(obj, "deny_tools", filePath),
    allow_tools: parseStringArrayField(obj, "allow_tools", filePath),
  };
}

export function loadToolPolicy(
  dataDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): { denyLists: string[][]; allowLists: string[][] } {
  const explicitPolicy = env.KONTEXTA_POLICY_FILE?.trim();
  const policyPath = explicitPolicy || join(dataDir ?? getDataDir(), "policy.json");
  const filePolicy = readPolicyFile(policyPath, Boolean(explicitPolicy));

  const envDeny = parseCsvList(env.KONTEXTA_DENY_TOOLS);
  const envAllow = parseCsvList(env.KONTEXTA_ALLOW_TOOLS);

  return {
    denyLists: [filePolicy?.deny_tools ?? [], envDeny].filter((l) => l.length > 0),
    allowLists: [filePolicy?.allow_tools ?? [], envAllow].filter((l) => l.length > 0),
  };
}

export function checkToolPolicy(
  toolName: string,
  dataDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): { allowed: boolean; reason?: string } {
  const { denyLists, allowLists } = loadToolPolicy(dataDir, env);

  for (const list of denyLists) {
    if (list.some((p) => matchesToolPattern(toolName, p))) {
      return { allowed: false, reason: `Tool "${toolName}" is denied by policy` };
    }
  }

  for (const list of allowLists) {
    if (!list.some((p) => matchesToolPattern(toolName, p))) {
      return { allowed: false, reason: `Tool "${toolName}" is not allowed by policy` };
    }
  }

  return { allowed: true };
}

export function assertToolAllowed(
  toolName: string,
  dataDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const res = checkToolPolicy(toolName, dataDir, env);
  if (!res.allowed) {
    throw new Error(res.reason ?? `Tool "${toolName}" is denied by policy`);
  }
}

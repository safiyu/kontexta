import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getDataDir } from "kxta-core";

export interface ToolPolicy {
  deny_tools: string[];
  allow_tools?: string[];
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

function parseOptionalCsvList(raw: string | undefined): string[] | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseOptionalStringArrayField(
  obj: Record<string, unknown>,
  key: string,
  source: string,
): string[] | undefined {
  const val = obj[key];
  if (val === undefined) return undefined;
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
    deny_tools: parseOptionalStringArrayField(obj, "deny_tools", filePath) ?? [],
    allow_tools: parseOptionalStringArrayField(obj, "allow_tools", filePath),
  };
}

export function loadToolPolicy(
  dataDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): { denyLists: string[][]; allowLists: string[][] } {
  const defaultPolicyPath = join(dataDir ?? getDataDir(), "policy.json");
  const defaultPolicy = readPolicyFile(defaultPolicyPath, false);

  const explicitPolicy = env.KONTEXTA_POLICY_FILE?.trim();
  const explicitFilePolicy =
    explicitPolicy && resolve(explicitPolicy) !== resolve(defaultPolicyPath)
      ? readPolicyFile(explicitPolicy, true)
      : null;

  const envDeny = parseOptionalCsvList(env.KONTEXTA_DENY_TOOLS) ?? [];
  const envAllow = parseOptionalCsvList(env.KONTEXTA_ALLOW_TOOLS);

  const denyLists = [
    defaultPolicy?.deny_tools ?? [],
    explicitFilePolicy?.deny_tools ?? [],
    envDeny,
  ].filter((l) => l.length > 0);

  // Preserve explicitly empty allow_tools lists (`[]`) so they fail closed (deny all).
  const allowLists: string[][] = [];
  if (defaultPolicy?.allow_tools !== undefined) allowLists.push(defaultPolicy.allow_tools);
  if (explicitFilePolicy?.allow_tools !== undefined) allowLists.push(explicitFilePolicy.allow_tools);
  if (envAllow !== undefined) allowLists.push(envAllow);

  return { denyLists, allowLists };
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

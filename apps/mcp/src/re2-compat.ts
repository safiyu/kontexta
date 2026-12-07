const MAX_REGEX_LENGTH = 1024;

interface GroupFrame {
  isLookaround: boolean;
  branchEndsWithQuantified: boolean;
  anyBranchUnsafeIfRepeated: boolean;
}

function readQuantifier(
  pattern: string,
  idx: number,
): { nextIdx: number; isRepeating: boolean; isOptionalOnly: boolean } | null {
  const ch = pattern[idx];
  if (ch === "+" || ch === "*") {
    const mod = pattern[idx + 1] === "?" || pattern[idx + 1] === "+" ? 1 : 0;
    return { nextIdx: idx + 1 + mod, isRepeating: true, isOptionalOnly: false };
  }
  if (ch === "?") {
    const mod = pattern[idx + 1] === "?" || pattern[idx + 1] === "+" ? 1 : 0;
    return { nextIdx: idx + 1 + mod, isRepeating: false, isOptionalOnly: true };
  }
  if (ch === "{") {
    const m = /^\{(\d+)(?:,(\d*))?\}([?+])?/.exec(pattern.slice(idx));
    if (m) {
      const min = Number(m[1]);
      const hasComma = m[0].includes(",");
      const max = hasComma ? (m[2] === "" || m[2] === undefined ? Infinity : Number(m[2])) : min;
      return {
        nextIdx: idx + m[0].length,
        isRepeating: max > 1,
        isOptionalOnly: min === 0 && max <= 1,
      };
    }
  }
  return null;
}

function applyAtomQuantifier(
  top: GroupFrame | undefined,
  q: { isRepeating: boolean; isOptionalOnly: boolean } | null,
  isZeroWidth: boolean,
): void {
  if (!top) return;
  if (q?.isRepeating) {
    top.branchEndsWithQuantified = true;
  } else if (q?.isOptionalOnly) {
    // Optional trailing token (e.g. `b?` in `(a+b?)+`) still allows adjacent `a+` repetitions
  } else if (!isZeroWidth) {
    // Required unquantified separator (e.g. `\.` in `(\d+\.)+` or `-` in `([a-z]+-)+`) breaks ambiguity
    top.branchEndsWithQuantified = false;
  }
}

/**
 * Pure-JS ReDoS safety check that respects `\` escapes, `[...]` character classes,
 * nested groups, and required literal separators (so safe patterns like
 * `^(\d+\.)+\d+$`, `^([a-z0-9]+-)+[a-z0-9]+$`, and `\(foo+\)+` never false-positive,
 * while `(a+)+`, `((a+))+`, `([a-z]*)+`, and `(a|b+)+` are rejected).
 */
export function assertSafeRegexPattern(pattern: string): void {
  if (pattern.length > MAX_REGEX_LENGTH) {
    throw new Error(`regex pattern exceeds max length of ${MAX_REGEX_LENGTH} characters`);
  }

  const stack: GroupFrame[] = [];
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    const top = stack[stack.length - 1];

    if (ch === "\\") {
      const esc = pattern[i + 1] ?? "";
      const isAnchor = esc === "b" || esc === "B";
      const q = readQuantifier(pattern, i + 2);
      applyAtomQuantifier(top, q, isAnchor);
      i = q ? q.nextIdx : i + 2;
      continue;
    }

    if (ch === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j++;
      if (pattern[j] === "]") j++;
      while (j < pattern.length && pattern[j] !== "]") {
        if (pattern[j] === "\\") j += 2;
        else j++;
      }
      const closeIdx = j < pattern.length ? j + 1 : pattern.length;
      const q = readQuantifier(pattern, closeIdx);
      applyAtomQuantifier(top, q, false);
      i = q ? q.nextIdx : closeIdx;
      continue;
    }

    if (ch === "(") {
      let next = i + 1;
      let isLookaround = false;
      if (pattern[next] === "?") {
        if (pattern.startsWith("?=", next) || pattern.startsWith("?!", next)) {
          isLookaround = true;
          next += 2;
        } else if (pattern.startsWith("?<=", next) || pattern.startsWith("?<!", next)) {
          isLookaround = true;
          next += 3;
        } else if (pattern.startsWith("?:", next)) {
          next += 2;
        } else if (pattern.startsWith("?<", next)) {
          const closeAngle = pattern.indexOf(">", next + 2);
          if (closeAngle !== -1) next = closeAngle + 1;
        }
      }
      stack.push({
        isLookaround,
        branchEndsWithQuantified: false,
        anyBranchUnsafeIfRepeated: false,
      });
      i = next;
      continue;
    }

    if (ch === "|") {
      if (top) {
        if (top.branchEndsWithQuantified) {
          top.anyBranchUnsafeIfRepeated = true;
        }
        top.branchEndsWithQuantified = false;
      }
      i++;
      continue;
    }

    if (ch === ")") {
      const closed = stack.pop();
      const q = readQuantifier(pattern, i + 1);
      if (closed && !closed.isLookaround) {
        if (closed.branchEndsWithQuantified) {
          closed.anyBranchUnsafeIfRepeated = true;
        }
        if (q?.isRepeating && closed.anyBranchUnsafeIfRepeated) {
          throw new Error("nested quantifiers are disallowed to prevent catastrophic backtracking");
        }
        const parent = stack[stack.length - 1];
        if (parent) {
          if (q?.isRepeating || closed.anyBranchUnsafeIfRepeated) {
            parent.branchEndsWithQuantified = true;
          } else if (!q?.isOptionalOnly) {
            parent.branchEndsWithQuantified = false;
          }
        }
      }
      i = q ? q.nextIdx : i + 1;
      continue;
    }

    if (ch === "^" || ch === "$") {
      i++;
      continue;
    }

    const q = readQuantifier(pattern, i + 1);
    applyAtomQuantifier(top, q, false);
    i = q ? q.nextIdx : i + 1;
  }
}

export function compileSafeRegExp(pattern: string, flags = ""): RegExp {
  assertSafeRegexPattern(pattern);
  return new RegExp(pattern, flags);
}

const CROSS_LINE_TOKEN_RE = /\(\?|\[\^|\\[sSWDnrvf]|\\x0[aAdD]|\\u000[aAdD]|\\c[jJmM]/;

/**
 * Build a multiline whole-file prefilter regex ONLY when the pattern cannot
 * match across newlines (prevents quadratic backtracking on negated classes
 * like `[^q]*` or `\s*` and avoids lookaround edge cases).
 */
export function buildLinePreFilter(pattern: string, caseInsensitive = false): RegExp | null {
  if (CROSS_LINE_TOKEN_RE.test(pattern)) return null;
  return compileSafeRegExp(pattern, caseInsensitive ? "im" : "m");
}

export default class SafeRegExp extends RegExp {
  constructor(pattern: string, flags?: string) {
    assertSafeRegexPattern(pattern);
    super(pattern, flags);
  }
}

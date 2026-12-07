import { checkAuth } from "@/lib/auth";
import { parseChangelog, type ChangelogRelease } from "@/lib/changelog-parser";
import { NextRequest, NextResponse } from "next/server";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

interface AboutPayload {
  version: string;
  license: string;
  changelog: string;
  releases: ChangelogRelease[];
  totalReleases: number;
}

// Cached across requests in production; bypassed in development so changelog edits appear live.
let cached: AboutPayload | null = null;

function findFirstExisting(candidates: string[]): string | null {
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function loadAboutInfo(): AboutPayload {
  const isDev = process.env.NODE_ENV === "development";
  if (cached && !isDev) return cached;

  const cwd = process.cwd();
  // cwd is the monorepo root for `next dev`/local, but `apps/web` for the
  // Next.js standalone server (server.js chdirs into __dirname).
  const packagePath = findFirstExisting([
    path.join(cwd, "package.json"),
    path.join(cwd, "..", "..", "package.json"),
  ]);
  const changelogPath = findFirstExisting([
    path.join(cwd, "CHANGELOG.md"),
    path.join(cwd, "..", "..", "CHANGELOG.md"),
  ]);

  let version = "unknown";
  let license = "Apache-2.0";
  let changelog = "";
  let releases: ChangelogRelease[] = [];
  let totalReleases = 0;

  if (packagePath) {
    try {
      const pkg = JSON.parse(readFileSync(packagePath, "utf-8"));
      if (typeof pkg.version === "string") version = pkg.version;
      if (typeof pkg.license === "string" && pkg.license.trim()) license = pkg.license;
    } catch (e) {
      console.warn("[/api/about] failed to read package.json:", e);
    }
  } else {
    console.warn("[/api/about] package.json not found");
  }

  if (changelogPath) {
    try {
      const changelogContent = readFileSync(changelogPath, "utf-8");
      const sections = changelogContent.split(/\n(?=## )/);
      changelog = sections.slice(0, 6).join("\n"); // header + 5 releases
      const parsed = parseChangelog(changelogContent, 25);
      releases = parsed.releases;
      totalReleases = parsed.totalReleases;
    } catch (e) {
      console.warn("[/api/about] failed to read CHANGELOG.md:", e);
    }
  } else {
    console.warn("[/api/about] CHANGELOG.md not found");
  }

  const info: AboutPayload = { version, license, changelog, releases, totalReleases };
  if (!isDev) cached = info;
  return info;
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  const { version, license, changelog, releases, totalReleases } = loadAboutInfo();
  return NextResponse.json({
    name: "Kontexta",
    author: "Safiyu",
    version,
    license,
    changelog,
    releases,
    totalReleases,
    links: {
      github: "https://github.com/safiyu/kontexta",
      releases: "https://github.com/safiyu/kontexta/releases",
      issues: "https://github.com/safiyu/kontexta/issues",
    },
  });
}

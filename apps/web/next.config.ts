import type { NextConfig } from "next";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const configDir = dirname(fileURLToPath(import.meta.url));

// Server-only / externalized packages. `serverExternalPackages` covers
// turbopack and most webpack production paths; the webpack callback below
// adds them to externals so they're loaded at runtime instead of bundled.
const NATIVE_SERVER_ONLY = [
  "node:sqlite", "archiver", "jsdom", "oniguruma", "kontexta-mcp",
  // Not native either, but MUST stay unbundled: kxta-core locates co-located
  // assets (db/migrations/*.sql, agent-rules/rules-block.md, rules-reference.md) via
  // fileURLToPath(import.meta.url). When webpack bundles it, import.meta.url
  // is frozen to the BUILD machine's absolute file:// URL: wrong on every
  // other machine, and fatal on Windows (fileURLToPath of a POSIX file URL
  // throws ERR_INVALID_FILE_URL_PATH, killing the instrumentation hook).
  // Externalizing keeps it a real module whose import.meta.url is computed
  // at runtime, and unifies the DB singleton with kontexta-mcp's copy.
  "kxta-core",
  // Not a native binding, but must stay unbundled for a different reason:
  // kxta-publish's PDF export (pdfmake -> pdfkit) loads pdfkit's standard-14
  // font metrics (*.afm) via a path built from pdfkit's own __dirname at
  // runtime. Webpack bundling relocates the CODE into the route's single
  // output file but not the co-located .afm files, so __dirname no longer
  // points anywhere near them: every export then fails with ENOENT.
  // require()'ing kxta-publish at runtime instead (like the rest of this
  // list) keeps pdfkit's own module layout: and therefore __dirname,
  // intact. apps/web depends on kxta-publish directly (a real, resolvable
  // workspace symlink), which is why THIS is the right thing to externalize
  // rather than pdfmake/pdfkit themselves, which apps/web can't resolve
  // directly at all (see the outputFileTracingIncludes comment below).
  "kxta-publish",
  "kxta-publish/render/pdf",
  "kxta-publish/render/html-export",
];

// pdfkit's *.afm font-metric files (see above) are loaded with a dynamic
// path join at runtime, not a static require(): Next's output-file tracer
// can't follow that, so standalone builds still silently omit them (this is
// a separate problem from bundling: it applies regardless of whether pdfkit
// is externalized or not) unless explicitly listed here.
//
// apps/web doesn't depend on pdfmake/pdfkit directly (only on kxta-publish,
// which exports a strict `exports` map with no `./package.json` subpath),
// so plain require.resolve("pdfkit/...") from here fails. Walk the real
// resolution chain instead: apps/web -> kxta-publish -> pdfmake -> pdfkit,
// via createRequire scoped to each package, so the result is correct
// regardless of pnpm's hoisting/hash-versioned directory names and stays
// correct across version bumps.
const kxtaPublishDir = join(dirname(require.resolve("kxta-publish/render/pdf")), "..", "..");
const publishRequire = createRequire(join(kxtaPublishDir, "package.json"));
const pdfmakeDir = dirname(publishRequire.resolve("pdfmake/package.json"));
const pdfmakeRequire = createRequire(join(pdfmakeDir, "package.json"));
// pdfkit >= 0.21 dropped the standard-14 *.afm metrics (fonts are JS
// modules now); js/data holds only ICC profiles. Resolve pdfkit's main
// entry — its exports map defines "." but not deep subpaths — and derive
// the data dir from there.
const pdfkitDir = dirname(pdfmakeRequire.resolve("pdfkit"));
const pdfkitDataDir = join(pdfkitDir, "js", "data");
// DejaVu Sans TTFs are read by kxta-publish/render/pdf via
// `require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")`. Same tracer
// story as the pdfkit .afm files: the read happens through a runtime
// path join, so Next's file tracer doesn't follow it and the standalone
// build ships without the fonts unless we list them here explicitly.
const dejavuTtfDir = dirname(publishRequire.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"));
// Glob patterns must use forward slashes even on Windows: path.relative()
// emits backslashes there, which glob engines treat as escape characters
// (breaking the pattern and sending the matcher scanning outside the repo).
const pdfkitDataGlob =
  "./" + relative(configDir, pdfkitDataDir).split(sep).join("/") + "/*.icc";
const dejavuTtfGlob =
  "./" + relative(configDir, dejavuTtfDir).split(sep).join("/") + "/DejaVuSans*.ttf";

function getLocalDevOrigins(): string[] {
  const origins = new Set<string>(["127.0.0.1"]);
  try {
    const interfaces = networkInterfaces();
    for (const entries of Object.values(interfaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.family === "IPv4" && !entry.internal) {
          origins.add(entry.address);
        }
      }
    }
  } catch {
    // Ignore interface enumeration failures (e.g. restricted sandboxes).
  }
  const extra = process.env.KONTEXTA_ALLOWED_DEV_ORIGINS || "";
  for (const item of extra.split(",")) {
    const trimmed = item.trim();
    if (trimmed) origins.add(trimmed);
  }
  return Array.from(origins);
}

const nextConfig: NextConfig = {
  // Statically inline NEXT_PUBLIC_WS_TOKEN even when unset so client modules
  // (e.g. use-websocket.ts) don't pull next/dist/build/polyfills/process.js.
  env: {
    NEXT_PUBLIC_WS_TOKEN: process.env.NEXT_PUBLIC_WS_TOKEN ?? "",
  },
  output: "standalone",
  experimental: {
    optimizePackageImports: ["lucide-react", "@radix-ui/react-dialog", "@radix-ui/react-dropdown-menu", "sonner"],
  },
  onDemandEntries: {
    maxInactiveAge: 10 * 60 * 1000,
    pagesBufferLength: 12,
  },
  // Browsers frame localhost from any origin: DENY blocks clickjacking into destructive actions on the signed-in dashboard.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  // Pin the file tracer to the monorepo root. Without this, Next infers a
  // workspace root by walking up for lockfiles; on Windows (notably GitHub
  // runners) that inference can land on the user profile dir, and tracing
  // then scandirs protected junctions like "C:\Users\<u>\Application Data"
  //: failing the whole build with EPERM.
  outputFileTracingRoot: join(configDir, "..", ".."),
  serverExternalPackages: NATIVE_SERVER_ONLY,
  // Cloud Workstations / LAN / proxied dev environments serve the page from a
  // hostname or IP different from `localhost`. Next 15 blocks cross-origin
  // `/_next/*` and `/__nextjs*` requests with 403 when `allowedDevOrigins`
  // is set unless the origin host is listed. Include host loopback/LAN IPv4
  // addresses plus any comma-separated entries in KONTEXTA_ALLOWED_DEV_ORIGINS.
  allowedDevOrigins: [
    "*.cloudworkstations.dev",
    "*.cluster-*.cloudworkstations.dev",
    ...getLocalDevOrigins(),
  ],
  // Every pattern below escapes the project dir (../..): on Windows,
  // Next's classic-glob trace collection walks such patterns through the
  // user profile and dies on protected junctions ("Application Data")
  // with EPERM (vercel/next.js#62281). Skip them on win32: they only
  // matter for standalone outputs that keep their traced node_modules
  // (the Docker image: built on Linux). The npm tarball resolves
  // kxta-core/pdfkit from real modules at runtime instead, and Windows
  // production builds are local/CI validation only.
  outputFileTracingIncludes:
    process.platform === "win32"
      ? {}
      : {
          "**/*": [
            "../../packages/core/src/agent-rules/rules-block.md",
            "../../packages/core/src/agent-rules/rules-reference.md",
            "../../packages/core/src/hooks/emit.mjs",
            "../../packages/core/src/db/migrations/*.sql",
            "../../CHANGELOG.md",
            pdfkitDataGlob,
            dejavuTtfGlob,
          ],
        },
  webpack: (config, { isServer }) => {
    if (isServer) {
      // Require at runtime: never bundle or re-evaluate. Critical for
      // native bindings (better-sqlite3, re2) which can only self-register
      // once per process.
      //
      // A plain string entry only externalizes an EXACT request match, not
      // subpath imports (e.g. "kxta-publish/render/pdf" would still get
      // bundled with a bare "kxta-publish" string entry, silently: this bit
      // the PDF export route). Match the package name or any subpath of it.
      const externalizeFn = ({ request }: { request?: string }, callback: (err?: null, result?: string) => void) => {
        if (request && NATIVE_SERVER_ONLY.some((name) => request === name || request.startsWith(name + "/"))) {
          return callback(null, `commonjs ${request}`);
        }
        callback();
      };
      config.externals = [
        ...(Array.isArray(config.externals) ? config.externals : config.externals ? [config.externals] : []),
        externalizeFn,
      ];
    } else {
      // On the client, alias to false (empty module) since they can't run in the browser.
      config.resolve.alias = {
        ...config.resolve.alias,
        ...Object.fromEntries(NATIVE_SERVER_ONLY.map((m) => [m, false])),
      };
    }
    return config;
  },
};
export default nextConfig;

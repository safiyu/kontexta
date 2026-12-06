import { checkAuth } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { readFile } from "kxta-core";
import { renderMarkdownToPdf, type PdfRenderOptions } from "kxta-publish/render/pdf";
import { ensureDbInitialized } from "@/lib/db-init";
import { basename } from "node:path";

const MAX_MERMAID_ENTRIES = 20;
const MAX_DATA_URL_CHARS = 5 * 1024 * 1024;
const PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

function sanitizeMermaidImages(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    if (count >= MAX_MERMAID_ENTRIES) break;
    if (
      typeof key === "string" &&
      key.length <= 8192 &&
      typeof val === "string" &&
      val.length <= MAX_DATA_URL_CHARS &&
      PNG_DATA_URL_RE.test(val)
    ) {
      out[key] = val;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

async function generatePdfResponse(
  req: NextRequest,
  idParam: string,
  options: Omit<PdfRenderOptions, "title" | "isMermaidFile">,
) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });

  try {
    ensureDbInitialized();
    const n = Number(idParam);
    if (!Number.isInteger(n) || n <= 0) {
      return NextResponse.json({ error: `Invalid id: ${idParam}` }, { status: 400 });
    }
    let file;
    try {
      file = readFile(n);
    } catch (err) {
      console.error("[export-pdf] readFile failed:", err);
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    let pdfBuffer: Buffer;
    try {
      pdfBuffer = await renderMarkdownToPdf(
        typeof file.content === "string" ? file.content : String(file.content ?? ""),
        {
          ...options,
          title: file.title,
          isMermaidFile: file.path.toLowerCase().endsWith(".mmd"),
        },
      );
    } catch (err: any) {
      console.error("[export-pdf] renderMarkdownToPdf failed:", err);
      return NextResponse.json({ error: `PDF generation failed: ${err?.message ?? err}` }, { status: 500 });
    }

    const filename = basename(file.path).replace(/\.(md|mmd)$/i, "") + ".pdf";
    const asciiSafe = filename
      .replace(/[\x00-\x1f\x7f"\\]/g, "_")
      .replace(/[^\x20-\x7e]/g, "_");
    const utf8Encoded = encodeURIComponent(filename).replace(
      /['()]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(pdfBuffer.byteLength),
        "Content-Disposition": `attachment; filename="${asciiSafe}"; filename*=UTF-8''${utf8Encoded}`,
      },
    });
  } catch (err: any) {
    console.error("[export-pdf] unexpected failure:", err);
    return NextResponse.json({ error: `Export failed: ${err?.message ?? err}` }, { status: 500 });
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });
  const { id } = await params;
  const themeParam = req.nextUrl.searchParams.get("theme");
  const theme = themeParam === "dark" ? "dark" : "light";
  return generatePdfResponse(req, id, { theme });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!checkAuth(req)) return new NextResponse("Unauthorized", { status: 401 });
  const { id } = await params;
  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // Allow empty/default POST body cleanly.
  }

  const theme = body.theme === "dark" ? "dark" : "light";
  const mermaidImages = sanitizeMermaidImages(body.mermaidImages);
  return generatePdfResponse(req, id, { theme, mermaidImages });
}

import pdfMake from "pdfmake";
import htmlToPdfmake from "html-to-pdfmake";
import { JSDOM } from "jsdom";
import MarkdownIt from "markdown-it";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

// Read DejaVu Sans TTF files as raw buffers once at module load time and register
// them in pdfmake's sharedVirtualfs so routes bundled with Next.js never hit ENOENT on
// standard-font or local font paths while keeping full Unicode arrow/checkmark coverage.
const dejavuFontsDir = dirname(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"));
const DEJAVU_KEYS = {
  normal: "dejavu-sans-normal.ttf",
  bold: "dejavu-sans-bold.ttf",
  italics: "dejavu-sans-italics.ttf",
  bolditalics: "dejavu-sans-bolditalics.ttf",
};
const DEJAVU_MONO_KEYS = {
  normal: "dejavu-sans-mono-normal.ttf",
  bold: "dejavu-sans-mono-bold.ttf",
  italics: "dejavu-sans-mono-italics.ttf",
  bolditalics: "dejavu-sans-mono-bolditalics.ttf",
};
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_KEYS.normal, readFileSync(join(dejavuFontsDir, "DejaVuSans.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_KEYS.bold, readFileSync(join(dejavuFontsDir, "DejaVuSans-Bold.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_KEYS.italics, readFileSync(join(dejavuFontsDir, "DejaVuSans-Oblique.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_KEYS.bolditalics, readFileSync(join(dejavuFontsDir, "DejaVuSans-BoldOblique.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_MONO_KEYS.normal, readFileSync(join(dejavuFontsDir, "DejaVuSansMono.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_MONO_KEYS.bold, readFileSync(join(dejavuFontsDir, "DejaVuSansMono-Bold.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_MONO_KEYS.italics, readFileSync(join(dejavuFontsDir, "DejaVuSansMono-Oblique.ttf")));
pdfMake.sharedVirtualfs.writeFileSync(DEJAVU_MONO_KEYS.bolditalics, readFileSync(join(dejavuFontsDir, "DejaVuSansMono-BoldOblique.ttf")));
pdfMake.setFonts({ DejaVuSans: DEJAVU_KEYS, DejaVuSansMono: DEJAVU_MONO_KEYS });
// Explicit deny-all resource policy: PDF rendering never fetches external URLs or reads arbitrary local paths.
(pdfMake as any).setUrlAccessPolicy?.(() => false);
(pdfMake as any).setLocalAccessPolicy?.(() => false);

export interface PdfRenderOptions {
  title?: string;
  theme?: "light" | "dark";
  /** Pre-rendered PNG data URLs (`data:image/png;base64,...`) keyed by diagram index ("0", "1", ...) or trimmed source. */
  mermaidImages?: Record<string, string>;
  isMermaidFile?: boolean;
}

interface PdfPalette {
  pageBg: string | null;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  heading: string;
  headingAccent: string;
  accent: string;
  inlineCodeText: string;
  inlineCodeBg: string;
  codeBg: string;
  codeBorder: string;
  codeText: string;
  blockquoteBorder: string;
  blockquoteBg: string;
  blockquoteText: string;
  tableHeaderBg: string;
  tableHeaderText: string;
  tableStripeBg: string;
  tableRowBg: string;
  tableBorder: string;
  divider: string;
}

const LIGHT_PALETTE: PdfPalette = {
  pageBg: null,
  textPrimary: "#0F274F",
  textSecondary: "#4A5874",
  textMuted: "#6B7A99",
  heading: "#0F274F",
  headingAccent: "#8E5E14",
  accent: "#B4781E",
  inlineCodeText: "#8E5E14",
  inlineCodeBg: "#F4F3EF",
  codeBg: "#F4F3EF",
  codeBorder: "#D8D3C7",
  codeText: "#0F274F",
  blockquoteBorder: "#B4781E",
  blockquoteBg: "#FBF6EC",
  blockquoteText: "#4A5874",
  tableHeaderBg: "#ECE9E2",
  tableHeaderText: "#0F274F",
  tableStripeBg: "#FAF9F6",
  tableRowBg: "#FFFFFF",
  tableBorder: "#CBD5E1",
  divider: "#D5D9E2",
};

const DARK_PALETTE: PdfPalette = {
  pageBg: "#090D16",
  textPrimary: "#E8EDF5",
  textSecondary: "#B8C2D4",
  textMuted: "#7D89A0",
  heading: "#F1F5F9",
  headingAccent: "#E5C079",
  accent: "#E09030",
  inlineCodeText: "#E5C079",
  inlineCodeBg: "#172033",
  codeBg: "#101624",
  codeBorder: "#26324A",
  codeText: "#E8EDF5",
  blockquoteBorder: "#E09030",
  blockquoteBg: "#181822",
  blockquoteText: "#B8C2D4",
  tableHeaderBg: "#172033",
  tableHeaderText: "#F1F5F9",
  tableStripeBg: "#101624",
  tableRowBg: "#090D16",
  tableBorder: "#26324A",
  divider: "#243047",
};

const CALLOUT_STYLES: Record<string, { label: string; color: string; lightBg: string; darkBg: string }> = {
  NOTE: { label: "Note", color: "#3B82F6", lightBg: "#EFF6FF", darkBg: "#121E33" },
  TIP: { label: "Tip", color: "#10B981", lightBg: "#ECFDF5", darkBg: "#10241E" },
  IMPORTANT: { label: "Important", color: "#8B5CF6", lightBg: "#F5F3FF", darkBg: "#1D1730" },
  WARNING: { label: "Warning", color: "#D97706", lightBg: "#FFFBEB", darkBg: "#261E10" },
  CAUTION: { label: "Caution", color: "#EF4444", lightBg: "#FEF2F2", darkBg: "#291418" },
};

// A4 width (595.28pt) minus left+right margins (44 + 44) = 507.28pt
const CONTENT_WIDTH = 507;
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MAX_MERMAID_IMAGE_CHARS = 5 * 1024 * 1024;
const PNG_DATA_URL_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;

interface ExtractedBlock {
  type: "code" | "mermaid";
  lang: string;
  raw: string;
  mermaidIndex: number;
}

export function isValidPngDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_MERMAID_IMAGE_CHARS &&
    PNG_DATA_URL_RE.test(value)
  );
}

/** Replace leading spaces with non-breaking spaces so pdfmake keeps code indentation intact. */
function preserveIndentation(line: string): string {
  if (line.length === 0) return "\u00A0";
  return line.replace(/^( +)/, (spaces) => "\u00A0".repeat(spaces.length)).replace(/\t/g, "\u00A0\u00A0");
}

function buildCodeBlockNode(raw: string, lang: string, palette: PdfPalette): Record<string, any> {
  const trimmed = raw.replace(/\n$/, "");
  const lines = trimmed.split("\n").map(preserveIndentation);
  const stack: any[] = [];

  if (lang) {
    stack.push({
      text: lang.toUpperCase(),
      font: "DejaVuSansMono",
      fontSize: 7.5,
      bold: true,
      color: palette.accent,
      margin: [0, 0, 0, 5],
    });
  }

  stack.push({
    text: lines.join("\n"),
    font: "DejaVuSansMono",
    fontSize: 8.8,
    lineHeight: 1.35,
    color: palette.codeText,
    preserveLeadingSpaces: true,
  });

  return {
    margin: [0, 6, 0, 12],
    unbreakable: lines.length <= 28,
    table: {
      widths: ["*"],
      body: [[{ stack, fillColor: palette.codeBg }]],
    },
    layout: {
      hLineWidth: () => 0.75,
      vLineWidth: () => 0.75,
      hLineColor: () => palette.codeBorder,
      vLineColor: () => palette.codeBorder,
      paddingLeft: () => 10,
      paddingRight: () => 10,
      paddingTop: () => 8,
      paddingBottom: () => 8,
    },
  };
}

function buildMermaidBlockNode(
  raw: string,
  mermaidIndex: number,
  options: PdfRenderOptions,
  palette: PdfPalette,
): Record<string, any> {
  const map = options.mermaidImages;
  const candidate =
    map?.[String(mermaidIndex)] ??
    map?.[raw.trim()] ??
    map?.[raw];

  if (isValidPngDataUrl(candidate)) {
    return {
      margin: [0, 8, 0, 14],
      unbreakable: true,
      table: {
        widths: ["*"],
        body: [
          [
            {
              stack: [
                {
                  image: candidate,
                  fit: [CONTENT_WIDTH - 24, 620],
                  alignment: "center",
                },
              ],
              fillColor: palette.codeBg,
            },
          ],
        ],
      },
      layout: {
        hLineWidth: () => 0.75,
        vLineWidth: () => 0.75,
        hLineColor: () => palette.codeBorder,
        vLineColor: () => palette.codeBorder,
        paddingLeft: () => 10,
        paddingRight: () => 10,
        paddingTop: () => 10,
        paddingBottom: () => 10,
      },
    };
  }

  return buildCodeBlockNode(raw, "mermaid diagram", palette);
}

function buildDividerLine(color: string, width = CONTENT_WIDTH, margin: [number, number, number, number] = [0, 4, 0, 10]) {
  return {
    margin,
    canvas: [
      {
        type: "line",
        x1: 0,
        y1: 0,
        x2: width,
        y2: 0,
        lineWidth: 0.75,
        lineColor: color,
      },
    ],
  };
}

function createPdfMarkdown(blocks: ExtractedBlock[], nonce: string): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: true, breaks: false });

  let mermaidCounter = 0;
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const lang = (token.info || "").trim().split(/\s+/)[0] ?? "";
    const isMermaid = lang.toLowerCase() === "mermaid";
    const blockIdx = blocks.length;
    blocks.push({
      type: isMermaid ? "mermaid" : "code",
      lang,
      raw: token.content ?? "",
      mermaidIndex: isMermaid ? mermaidCounter++ : -1,
    });
    return `\n<p>@@KXTA_${nonce}_${blockIdx}@@</p>\n`;
  };

  // Turn GFM task-list checkboxes (`- [x] ` / `- [ ] `) into crisp Unicode symbols
  // so DejaVu Sans renders them cleanly without leaking literal brackets.
  md.core.ruler.after("inline", "kxta-task-list", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "inline" || !tokens[i].children?.length) continue;
      if (i < 2 || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") continue;
      const firstChild = tokens[i].children![0];
      if (!firstChild || firstChild.type !== "text") continue;
      const match = /^\[([ xX])\]\s+/.exec(firstChild.content);
      if (match) {
        const checked = match[1].toLowerCase() === "x";
        firstChild.content = `${checked ? "☑" : "☐"}  ${firstChild.content.slice(match[0].length)}`;
      }
    }
    return false;
  });

  return md;
}

function extractPlainText(node: any): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(extractPlainText).join("");
  if (node && typeof node === "object") {
    if (node.text !== undefined) return extractPlainText(node.text);
    if (node.stack !== undefined) return extractPlainText(node.stack);
  }
  return "";
}

function transformBlockquoteNode(node: any, palette: PdfPalette, isDark: boolean): Record<string, any> {
  const stack: any[] = Array.isArray(node.stack) ? node.stack : [node];
  const rawText = extractPlainText(stack).trimStart();
  const alertMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(rawText);

  let accentColor = palette.blockquoteBorder;
  let bgColor = palette.blockquoteBg;
  let headerLabel: string | null = null;
  let isCallout = false;

  if (alertMatch) {
    const key = alertMatch[1].toUpperCase();
    const spec = CALLOUT_STYLES[key];
    if (spec) {
      isCallout = true;
      accentColor = spec.color;
      bgColor = isDark ? spec.darkBg : spec.lightBg;
      headerLabel = spec.label.toUpperCase();
      stripAlertMarkerFromStack(stack, alertMatch[0]);
    }
  }

  const styledStack = stack.map((child, idx) => {
    const next = transformNode(child, palette, isDark);
    if (next && typeof next === "object") {
      if (!next.color) next.color = isCallout ? palette.textPrimary : palette.blockquoteText;
      if (!isCallout && next.italics === undefined) next.italics = true;
      if (idx === stack.length - 1) {
        next.margin = [0, 0, 0, 0];
      } else {
        next.margin = [0, 0, 0, 5];
      }
    }
    return next;
  });

  const cellStack: any[] = [];
  if (headerLabel) {
    cellStack.push({
      text: headerLabel,
      fontSize: 8.5,
      bold: true,
      color: accentColor,
      margin: [0, 0, 0, 4],
    });
  }
  cellStack.push(...styledStack);

  return {
    margin: [0, 6, 0, 12],
    unbreakable: true,
    table: {
      widths: ["*"],
      body: [[{ stack: cellStack, fillColor: bgColor }]],
    },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: (i: number) => (i === 0 ? 3 : 0),
      vLineColor: () => accentColor,
      paddingLeft: () => 12,
      paddingRight: () => 10,
      paddingTop: () => 8,
      paddingBottom: () => 8,
    },
  };
}

function stripAlertMarkerFromStack(stack: any[], marker: string) {
  for (let i = 0; i < stack.length; i++) {
    const item = stack[i];
    if (typeof item === "string") {
      const idx = item.indexOf(marker.trimEnd());
      if (idx !== -1) {
        stack[i] = item.slice(idx + marker.trimEnd().length).replace(/^\s+/, "");
        return;
      }
    } else if (item && typeof item === "object") {
      if (typeof item.text === "string") {
        const key = marker.trimEnd();
        const idx = item.text.indexOf(key);
        if (idx !== -1) {
          item.text = item.text.slice(idx + key.length).replace(/^\s+/, "");
          return;
        }
      } else if (Array.isArray(item.text)) {
        stripAlertMarkerFromStack(item.text, marker);
        // Drop leading <br> left after [!NOTE]\n
        if (item.text[0] && typeof item.text[0] === "object" && (item.text[0].text === "" || item.text[0].nodeName === "BR")) {
          while (
            item.text.length > 0 &&
            typeof item.text[0] === "object" &&
            (item.text[0].text === "" || item.text[0].nodeName === "BR")
          ) {
            item.text.shift();
          }
        }
        return;
      }
    }
  }
}

function transformTableNode(node: any, palette: PdfPalette, isDark: boolean): Record<string, any> {
  const rows: any[][] = Array.isArray(node?.table?.body) ? node.table.body : [];
  if (rows.length === 0) return node;

  const colCount = Math.max(1, ...rows.map((r) => (Array.isArray(r) ? r.length : 0)));
  const widths = Array.from({ length: colCount }, () => "*");

  let hasThead = false;
  const styledRows = rows.map((row, rowIdx) =>
    row.map((cell) => {
      const isHeader =
        cell?.nodeName === "TH" ||
        (Array.isArray(cell?.style) && cell.style.includes("html-thead"));
      if (rowIdx === 0 && isHeader) hasThead = true;

      const transformed = transformNode(cell, palette, isDark);
      const cellObj =
        transformed && typeof transformed === "object" && !Array.isArray(transformed)
          ? { ...transformed }
          : { text: transformed };

      delete cellObj.fillColor;
      cellObj.color = isHeader ? palette.tableHeaderText : palette.textPrimary;
      cellObj.fontSize = 9.5;
      cellObj.fillColor = isHeader
        ? palette.tableHeaderBg
        : rowIdx % 2 === 1
          ? palette.tableRowBg
          : palette.tableStripeBg;
      if (isHeader) cellObj.bold = true;
      return cellObj;
    }),
  );

  return {
    margin: [0, 8, 0, 14],
    table: {
      widths,
      headerRows: hasThead ? 1 : 0,
      dontBreakRows: true,
      body: styledRows,
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 || i === styledRows.length ? 0.8 : 0.5),
      vLineWidth: () => 0.5,
      hLineColor: () => palette.tableBorder,
      vLineColor: () => palette.tableBorder,
      paddingLeft: () => 8,
      paddingRight: () => 8,
      paddingTop: () => 6,
      paddingBottom: () => 6,
    },
  };
}

function transformNode(node: any, palette: PdfPalette, isDark: boolean): any {
  if (node == null || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    const out: any[] = [];
    for (const item of node) {
      const next = transformNode(item, palette, isDark);
      if (Array.isArray(next)) out.push(...next);
      else out.push(next);
    }
    return out;
  }

  // Normalize anchors, inline code, strong
  if (node.nodeName === "A") {
    const out = { ...node, color: palette.accent, decoration: "underline" };
    if (Array.isArray(out.text)) out.text = transformNode(out.text, palette, isDark);
    return out;
  }
  if (node.nodeName === "CODE") {
    return {
      ...node,
      font: "DejaVuSansMono",
      fontSize: 9.2,
      color: palette.inlineCodeText,
      background: palette.inlineCodeBg,
    };
  }
  if (node.nodeName === "STRONG" || node.nodeName === "B") {
    const out = { ...node, bold: true, color: palette.heading };
    if (Array.isArray(out.text)) out.text = transformNode(out.text, palette, isDark);
    return out;
  }

  // Heading hierarchy matching MarkdownViewer + subtle bottom rules under H1 & H2
  if (node.nodeName === "H1") {
    const existingStyle = Array.isArray(node.style) ? node.style : node.style ? [node.style] : [];
    const heading = {
      ...node,
      style: [...existingStyle, "kxtaHeadingText"],
      fontSize: 21,
      bold: true,
      color: palette.heading,
      margin: [0, 4, 0, 5],
      lineHeight: 1.2,
      text: Array.isArray(node.text) ? transformNode(node.text, palette, isDark) : node.text,
    };
    const divider = {
      ...buildDividerLine(palette.divider, CONTENT_WIDTH, [0, 0, 0, 12]),
      style: "kxtaHeadingDivider",
    };
    return {
      stack: [heading, divider],
      unbreakable: true,
      headlineLevel: 1,
    };
  }
  if (node.nodeName === "H2") {
    const existingStyle = Array.isArray(node.style) ? node.style : node.style ? [node.style] : [];
    const heading = {
      ...node,
      style: [...existingStyle, "kxtaHeadingText"],
      fontSize: 15.5,
      bold: true,
      color: palette.heading,
      margin: [0, 14, 0, 4],
      lineHeight: 1.25,
      text: Array.isArray(node.text) ? transformNode(node.text, palette, isDark) : node.text,
    };
    const divider = {
      ...buildDividerLine(palette.divider, CONTENT_WIDTH, [0, 0, 0, 9]),
      style: "kxtaHeadingDivider",
    };
    return {
      stack: [heading, divider],
      unbreakable: true,
      headlineLevel: 2,
    };
  }
  if (node.nodeName === "H3") {
    return {
      ...node,
      headlineLevel: 3,
      fontSize: 13,
      bold: true,
      color: palette.headingAccent,
      margin: [0, 11, 0, 4],
      lineHeight: 1.3,
      text: Array.isArray(node.text) ? transformNode(node.text, palette, isDark) : node.text,
    };
  }
  if (node.nodeName === "H4") {
    return {
      ...node,
      headlineLevel: 4,
      fontSize: 11.5,
      bold: true,
      color: palette.heading,
      margin: [0, 9, 0, 3],
      text: Array.isArray(node.text) ? transformNode(node.text, palette, isDark) : node.text,
    };
  }
  if (node.nodeName === "H5" || node.nodeName === "H6") {
    return {
      ...node,
      fontSize: 10.5,
      bold: true,
      color: node.nodeName === "H6" ? palette.textSecondary : palette.heading,
      margin: [0, 8, 0, 3],
      text: Array.isArray(node.text) ? transformNode(node.text, palette, isDark) : node.text,
    };
  }

  if (node.nodeName === "HR") {
    return buildDividerLine(palette.divider, CONTENT_WIDTH, [0, 12, 0, 12]);
  }
  if (node.nodeName === "BLOCKQUOTE") {
    return transformBlockquoteNode(node, palette, isDark);
  }
  if (node.nodeName === "TABLE") {
    return transformTableNode(node, palette, isDark);
  }
  if (node.nodeName === "UL" || node.nodeName === "OL") {
    const key = node.ul ? "ul" : "ol";
    const items = Array.isArray(node[key])
      ? node[key].map((li: any) => {
          const transformedLi = transformNode(li, palette, isDark);
          if (key === "ul") {
            const plain = extractPlainText(transformedLi).trimStart();
            if (plain.startsWith("☑") || plain.startsWith("☐")) {
              if (transformedLi && typeof transformedLi === "object" && !Array.isArray(transformedLi)) {
                return { ...transformedLi, listType: "none" };
              }
              return { text: transformedLi, listType: "none" };
            }
          }
          return transformedLi;
        })
      : [];
    return {
      ...node,
      [key]: items,
      color: palette.textPrimary,
      margin: [0, 3, 0, 8],
    };
  }

  const clone: Record<string, any> = { ...node };
  if (clone.nodeName === "P") {
    clone.margin = [0, 3, 0, 8];
    clone.color = palette.textPrimary;
  }
  if (Array.isArray(clone.text)) clone.text = transformNode(clone.text, palette, isDark);
  if (Array.isArray(clone.stack)) clone.stack = transformNode(clone.stack, palette, isDark);
  return clone;
}

function replaceExtractedPlaceholders(
  nodes: any[],
  blocks: ExtractedBlock[],
  nonce: string,
  options: PdfRenderOptions,
  palette: PdfPalette,
): any[] {
  const tokenRe = new RegExp(`^@@KXTA_${nonce}_(\\d+)@@$`);
  const out: any[] = [];
  for (const node of nodes) {
    const raw = extractPlainText(node).trim();
    const match = tokenRe.exec(raw);
    if (match) {
      const idx = Number(match[1]);
      const block = blocks[idx];
      if (block) {
        if (block.type === "mermaid") {
          out.push(buildMermaidBlockNode(block.raw, block.mermaidIndex, options, palette));
        } else {
          out.push(buildCodeBlockNode(block.raw, block.lang, palette));
        }
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

/**
 * Render markdown (or standalone Mermaid `.mmd` source when `isMermaidFile` is true)
 * to a styled PDF buffer matching the Kontexta web viewer typography, tables, callouts,
 * code blocks, theme polarity, and rendered Mermaid diagrams.
 */
export async function renderMarkdownToPdf(
  content: string,
  options: PdfRenderOptions = {},
): Promise<Buffer> {
  const isDark = options.theme === "dark";
  const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
  const nonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const blocks: ExtractedBlock[] = [];

  const source = options.isMermaidFile
    ? `\`\`\`mermaid\n${content.replace(/\n$/, "")}\n\`\`\`\n`
    : content;

  const md = createPdfMarkdown(blocks, nonce);
  const html = md.render(source);
  const { window } = new JSDOM("");

  const rawBody = htmlToPdfmake(html, {
    window,
    defaultStyles: {
      code: { font: "DejaVuSansMono", fontSize: 9.2 },
      pre: { font: "DejaVuSansMono", fontSize: 8.8 },
    },
  });

  const nodesArray = Array.isArray(rawBody) ? rawBody : [rawBody];
  const replaced = replaceExtractedPlaceholders(nodesArray, blocks, nonce, options, palette);
  const transformed = transformNode(replaced, palette, isDark);

  const docDefinition: any = {
    pageSize: "A4",
    pageMargins: [44, 48, 44, 52],
    info: {
      title: options.title || "Kontexta Document",
      creator: "Kontexta",
    },
    styles: {
      kxtaHeadingText: {},
      kxtaHeadingDivider: {},
    },
    defaultStyle: {
      font: "DejaVuSans",
      fontSize: 10.5,
      lineHeight: 1.45,
      color: palette.textPrimary,
    },
    content: transformed,
    pageBreakBefore: (currentNode: any, helpers: any) => {
      if (!currentNode?.headlineLevel) return false;
      const previousOnPage: any[] = helpers?.getPreviousNodesOnPage?.() ?? [];
      if (previousOnPage.length === 0) return false;
      const nextPageNodes: any[] = helpers?.getNodesOnNextPage?.() ?? [];
      if (nextPageNodes.length === 0) return false;
      const followingOnPage: any[] = helpers?.getFollowingNodesOnPage?.() ?? [];
      const nonHeadingFollowing = followingOnPage.filter((n: any) => {
        const s = n?.style;
        const isInner =
          s === "kxtaHeadingText" ||
          s === "kxtaHeadingDivider" ||
          (Array.isArray(s) && (s.includes("kxtaHeadingText") || s.includes("kxtaHeadingDivider")));
        return !isInner;
      });
      return nonHeadingFollowing.length === 0;
    },
    footer: (currentPage: number, pageCount: number) => ({
      margin: [44, 12, 44, 0],
      columns: [
        {
          text: options.title ? options.title : "Kontexta",
          fontSize: 8,
          color: palette.textMuted,
        },
        {
          text: `Page ${currentPage} of ${pageCount}`,
          fontSize: 8,
          alignment: "right",
          color: palette.textMuted,
        },
      ],
    }),
  };

  if (palette.pageBg) {
    docDefinition.background = () => [
      {
        canvas: [
          {
            type: "rect",
            x: 0,
            y: 0,
            w: A4_WIDTH,
            h: A4_HEIGHT,
            color: palette.pageBg,
          },
        ],
      },
    ];
  }

  const doc = pdfMake.createPdf(docDefinition);
  return doc.getBuffer();
}

/**
 * Seller-written product descriptions.
 *
 * Descriptions are stored as the seller typed them. Many listings use a
 * small Markdown subset (`**bold**`, lists, headings). This module turns
 * that subset into HTML the storefront can show, and into plain text for
 * meta tags. Raw HTML is never passed through: every character is escaped
 * first, then only the tags this file emits are added.
 *
 * Links are limited to http and https. Anything else stays as the visible
 * label, with no href.
 */

const META_MAX = 160;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** Only http(s) URLs become links. javascript:, data: and relative paths do not. */
export function safeHref(raw: string): string | null {
  const trimmed = decodeBasicEntities(raw).trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Placeholder that cannot appear in escaped seller text. */
const SLOT = "\u0000";

/**
 * Underscore emphasis only at word boundaries, so snake_case names and
 * file names such as start_here_guide.pdf keep their underscores.
 */
const UNDERSCORE_BOLD = /(^|[^\p{L}\p{N}_])__([^_\n]+)__(?![\p{L}\p{N}_])/gu;
const UNDERSCORE_ITALIC = /(^|[^\p{L}\p{N}_])_([^_\n]+)_(?![\p{L}\p{N}_])/gu;

function applyEmphasis(text: string): string {
  let next = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  next = next.replace(UNDERSCORE_BOLD, "$1<strong>$2</strong>");
  next = next.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  next = next.replace(UNDERSCORE_ITALIC, "$1<em>$2</em>");
  return next;
}

function restoreSlots(text: string, slots: string[]): string {
  return text.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => slots[Number(index)] ?? "");
}

function renderInline(escaped: string): string {
  const slots: string[] = [];
  const stash = (html: string) => {
    slots.push(html);
    return `${SLOT}${slots.length - 1}${SLOT}`;
  };

  // Code and links become HTML first. Later emphasis must not rewrite
  // href values or the text inside <code>.
  let text = escaped.replace(/`([^`]+)`/g, (_match, code: string) => stash(`<code>${code}</code>`));

  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label: string, href: string) => {
    const safe = safeHref(href);
    if (!safe) return label;
    return stash(
      `<a href="${escapeHtml(safe)}" rel="noopener noreferrer" target="_blank">${applyEmphasis(label)}</a>`,
    );
  });

  return restoreSlots(applyEmphasis(text), slots);
}

function isBlockStart(line: string): boolean {
  return /^(#{1,3})\s+\S/.test(line) || /^[-*]\s+\S/.test(line) || /^\d+\.\s+\S/.test(line);
}

/**
 * Render a seller description as sanitized HTML. Empty input yields "".
 * The output is safe to put in `dangerouslySetInnerHTML` because every
 * seller character was escaped before any tag was added.
 */
export function renderProductMarkdown(source: string | null | undefined): string {
  if (!source) return "";
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      // The product name is already the page h1, so description headings
      // start at h2 and keep the same visual sizes.
      const level = heading[1].length + 1;
      html.push(`<h${level} dir="auto">${renderInline(escapeHtml(heading[2].trim()))}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(`<li dir="auto">${renderInline(escapeHtml(lines[i].replace(/^[-*]\s+/, "")))}</li>`);
        i += 1;
      }
      html.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(`<li dir="auto">${renderInline(escapeHtml(lines[i].replace(/^\d+\.\s+/, "")))}</li>`);
        i += 1;
      }
      html.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph.push(renderInline(escapeHtml(lines[i])));
      i += 1;
    }
    html.push(`<p dir="auto">${paragraph.join("<br />")}</p>`);
  }

  return html.join("");
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(UNDERSCORE_BOLD, "$1$2")
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2")
    .replace(UNDERSCORE_ITALIC, "$1$2");
}

/**
 * Plain text of a description: markdown markers removed, HTML tags dropped,
 * whitespace collapsed. Used for cards that only have room for a snippet
 * and as the source of meta descriptions.
 */
export function productPlainText(source: string | null | undefined): string {
  if (!source) return "";
  const withoutTags = source.replace(/<[^>]*>/g, " ");
  const lines = withoutTags.replace(/\r\n/g, "\n").split("\n").map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return "";
    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    const body = heading ? heading[2] : trimmed.replace(/^[-*]\s+/, "").replace(/^\d+\.\s+/, "");
    return stripInlineMarkdown(body);
  });
  return lines
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A meta / OG / Twitter description: plain text, never markdown, never a
 * cut-off marker. Truncates on a word boundary when the text is long.
 */
export function productMetaDescription(
  source: string | null | undefined,
  fallback: string,
  max = META_MAX,
): string {
  const plain = productPlainText(source);
  const text = plain || fallback;
  if (text.length <= max) return text;

  const sliced = text.slice(0, max);
  const lastSpace = sliced.lastIndexOf(" ");
  const cut = (lastSpace >= Math.floor(max * 0.6) ? sliced.slice(0, lastSpace) : sliced)
    .replace(/[*_`#]+$/g, "")
    .trimEnd();
  return `${cut}…`;
}

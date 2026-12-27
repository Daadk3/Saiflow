/**
 * Markdown subset used by the Arabic blog articles: headings, paragraphs,
 * blockquotes, lists, tables, bold, and links. HTML in the source is escaped.
 * Links to https://www.saiflow.io become relative paths so preview hosts work.
 */

const SITE_ORIGIN = "https://www.saiflow.io";

export function toInternalHref(href: string): string {
  if (href === SITE_ORIGIN) return "/";
  if (href.startsWith(`${SITE_ORIGIN}/`) || href.startsWith(`${SITE_ORIGIN}#`) || href.startsWith(`${SITE_ORIGIN}?`)) {
    return href.slice(SITE_ORIGIN.length) || "/";
  }
  return href;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInline(text: string): string {
  const parts: string[] = [];
  const pattern = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    parts.push(escapeHtml(text.slice(last, match.index)));
    if (match[1] !== undefined && match[2] !== undefined) {
      const href = toInternalHref(match[2]);
      const external = /^https?:\/\//i.test(href);
      const attrs = external
        ? ` href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"`
        : ` href="${escapeHtml(href)}"`;
      parts.push(`<a${attrs}>${renderInline(match[1])}</a>`);
    } else if (match[3] !== undefined) {
      parts.push(`<strong>${escapeHtml(match[3])}</strong>`);
    }
    last = match.index + match[0].length;
  }
  parts.push(escapeHtml(text.slice(last)));
  return parts.join("");
}

function isTableSeparator(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function renderTable(rows: string[]): string {
  if (rows.length < 2) return "";
  const header = splitTableRow(rows[0]);
  const body = rows.slice(2).map(splitTableRow);
  const thead = `<thead><tr>${header.map((cell) => `<th>${renderInline(cell)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${body
    .map(
      (cells) =>
        `<tr>${cells
          .map((cell, index) => {
            const label = renderInline(header[index] ?? "");
            return `<td><span class="blog-table-label">${label}</span><span class="blog-table-value">${renderInline(cell)}</span></td>`;
          })
          .join("")}</tr>`
    )
    .join("")}</tbody>`;
  return `<div class="blog-table-wrap"><table>${thead}${tbody}</table></div>`;
}

function headingTag(level: number): "h2" | "h3" | "h4" {
  if (level <= 2) return "h2";
  if (level === 3) return "h3";
  return "h4";
}

/**
 * Render article markdown to HTML. The leading H1 is omitted because the page
 * already renders the front-matter h1 as the single page heading.
 */
export function renderArticleMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let i = 0;
  let skippedLeadingH1 = false;

  const flushParagraph = (buf: string[]) => {
    if (buf.length === 0) return;
    html.push(`<p>${renderInline(buf.join(" "))}</p>`);
    buf.length = 0;
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === "") {
      i += 1;
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      if (level === 1 && !skippedLeadingH1) {
        skippedLeadingH1 = true;
        i += 1;
        continue;
      }
      const tag = headingTag(level);
      html.push(`<${tag}>${renderInline(heading[2])}</${tag}>`);
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quote.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      html.push(`<blockquote><p>${renderInline(quote.join(" "))}</p></blockquote>`);
      continue;
    }

    if (trimmed.startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(lines[i]);
        i += 1;
      }
      html.push(renderTable(rows));
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      html.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      html.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ol>`);
      continue;
    }

    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("|") &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    flushParagraph(para);
  }

  return html.join("\n");
}

export function extractFaqFromMarkdown(markdown: string): Array<{ question: string; answer: string }> {
  const faqStart = markdown.search(/^## أسئلة شائعة\s*$/m);
  if (faqStart === -1) return [];
  const after = markdown.slice(faqStart);
  const nextH2 = after.slice(1).search(/^## /m);
  const section = nextH2 === -1 ? after : after.slice(0, nextH2 + 1);
  const items: Array<{ question: string; answer: string }> = [];
  const blocks = section.split(/^### /m).slice(1);
  for (const block of blocks) {
    const [questionLine, ...rest] = block.split("\n");
    const answer = rest
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join(" ");
    items.push({ question: questionLine.trim(), answer });
  }
  return items;
}

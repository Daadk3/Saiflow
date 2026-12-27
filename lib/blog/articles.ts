import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SITE_URL } from "@/lib/site-url";
import { extractFaqFromMarkdown, renderArticleMarkdown } from "@/lib/blog/markdown";

export type FaqJsonLd = {
  "@context": string;
  "@type": "FAQPage";
  "@id": string;
  url: string;
  inLanguage: string;
  mainEntity: Array<{
    "@type": "Question";
    name: string;
    acceptedAnswer: { "@type": "Answer"; text: string };
  }>;
};

export type BreadcrumbJsonLd = {
  "@context": string;
  "@type": "BreadcrumbList";
  "@id": string;
  itemListElement: Array<{
    "@type": "ListItem";
    position: number;
    name: string;
    item: string;
  }>;
};

export const ARABIC_BLOG_SLUGS = [
  "digital-products-platform-saudi",
  "how-to-sell-digital-product",
] as const;

export type ArabicBlogSlug = (typeof ARABIC_BLOG_SLUGS)[number];

export type ArabicBlogArticle = {
  slug: ArabicBlogSlug;
  path: `/blog/${ArabicBlogSlug}`;
  canonicalUrl: string;
  title: string;
  description: string;
  h1: string;
  language: string;
  author: string;
  bodyMarkdown: string;
  html: string;
  faq: FaqJsonLd;
  breadcrumb: BreadcrumbJsonLd;
};

function readJson<T>(filename: string): T {
  return JSON.parse(readFileSync(join(process.cwd(), "content/blog", filename), "utf8")) as T;
}

function parseFrontMatter(raw: string): { data: Record<string, string>; body: string } {
  if (!raw.startsWith("---\n")) {
    throw new Error("article is missing front matter");
  }
  const end = raw.indexOf("\n---\n", 4);
  if (end === -1) {
    throw new Error("article front matter is not closed");
  }
  const yaml = raw.slice(4, end);
  const body = raw.slice(end + 5).replace(/^\n/, "");
  const data: Record<string, string> = {};
  for (const line of yaml.split("\n")) {
    const quoted = /^([A-Za-z0-9_]+):\s*"(.*)"\s*$/.exec(line);
    const bare = /^([A-Za-z0-9_]+):\s*(\S+)\s*$/.exec(line);
    const match = quoted ?? bare;
    if (!match) {
      throw new Error(`unsupported front matter line: ${line}`);
    }
    data[match[1]] = match[2];
  }
  return { data, body };
}

function required(data: Record<string, string>, key: string): string {
  const value = data[key];
  if (!value) throw new Error(`missing front matter field ${key}`);
  return value;
}

export function isArabicBlogSlug(slug: string): slug is ArabicBlogSlug {
  return (ARABIC_BLOG_SLUGS as readonly string[]).includes(slug);
}

export function loadArabicBlogArticle(slug: ArabicBlogSlug): ArabicBlogArticle {
  const raw = readFileSync(join(process.cwd(), "content/blog", `${slug}.md`), "utf8");
  const { data, body } = parseFrontMatter(raw);
  const path = `/blog/${slug}` as const;
  return {
    slug,
    path,
    canonicalUrl: `${SITE_URL}${path}`,
    title: required(data, "title"),
    description: required(data, "description"),
    h1: required(data, "h1"),
    language: required(data, "language"),
    author: required(data, "author"),
    bodyMarkdown: body,
    html: renderArticleMarkdown(body),
    faq: readJson<FaqJsonLd>(`faq-${slug}.json`),
    breadcrumb: readJson<BreadcrumbJsonLd>(`breadcrumb-${slug}.json`),
  };
}

export function listArabicBlogArticles(): ArabicBlogArticle[] {
  return ARABIC_BLOG_SLUGS.map(loadArabicBlogArticle);
}

export function articleJsonLd(article: ArabicBlogArticle) {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.h1,
    description: article.description,
    inLanguage: article.language,
    url: article.canonicalUrl,
    mainEntityOfPage: article.canonicalUrl,
    author: {
      "@type": "Organization",
      name: "SaiFlow",
      url: SITE_URL,
    },
    publisher: {
      "@type": "Organization",
      name: "SaiFlow",
      url: SITE_URL,
    },
  };
}

export function visibleFaqMatchesJsonLd(article: ArabicBlogArticle): boolean {
  const visible = extractFaqFromMarkdown(article.bodyMarkdown);
  const marked = article.faq.mainEntity;
  if (visible.length !== marked.length) return false;
  return visible.every(
    (item, index) =>
      item.question === marked[index].name && item.answer === marked[index].acceptedAnswer.text
  );
}

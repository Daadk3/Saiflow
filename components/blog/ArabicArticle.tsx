import Link from "next/link";
import type { ArabicBlogArticle } from "@/lib/blog/articles";
import { articleJsonLd } from "@/lib/blog/articles";

export default function ArabicArticle({ article }: { article: ArabicBlogArticle }) {
  const jsonLd = [articleJsonLd(article), article.faq, article.breadcrumb];

  return (
    <div className="bg-[#0a0a0a] min-h-screen" lang={article.language} dir="rtl">
      {jsonLd.map((data, index) => (
        <script
          key={index}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
        />
      ))}

      <section className="border-b border-gray-800 bg-[#0a0a0a] py-12">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <nav aria-label="مسار التنقل" className="mb-8 text-sm text-gray-400">
            <ol className="flex flex-wrap items-center gap-2">
              <li>
                <Link href="/" className="hover:text-white transition-colors">
                  الرئيسية
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li>
                <Link href="/blog" className="hover:text-white transition-colors">
                  المدونة
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li className="text-gray-300">{article.breadcrumb.itemListElement[2].name}</li>
            </ol>
          </nav>

          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white mb-6 leading-tight">
            {article.h1}
          </h1>
        </div>
      </section>

      <section className="py-12">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <article
            className="blog-article text-gray-300 leading-8 text-base sm:text-lg"
            dangerouslySetInnerHTML={{ __html: article.html }}
          />
        </div>
      </section>
    </div>
  );
}

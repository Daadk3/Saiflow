import Link from "next/link";
import Image from "next/image";
import { listArabicBlogArticles } from "@/lib/blog/articles";

// Sample blog posts data
const blogPosts = [
  {
    slug: "introducing-saiflow",
    title: "Introducing Saiflow",
    excerpt: "SaiFlow is an Arabic-first marketplace for digital products in Arabic and English. SaiFlow's own stores are selling now. Opening a shop as an outside seller is early access.",
    author: "Saiflow Team",
    date: "2026-07-01",
    category: "Product",
    featuredImage: "/mascot.png",
    readTime: "5 min read",
  },
      ];

const categories = ["All", "Product", "Tips", "Marketing", "Updates"];

export default function BlogPage() {
  const arabicPosts = listArabicBlogArticles();

  return (
    <div className="bg-[#0a0a0a] min-h-screen">
      {/* Header */}
      <section className="border-b border-gray-800 bg-[#0a0a0a] py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center">
            <h1 className="text-4xl sm:text-5xl font-bold text-white mb-4">
              Saiflow Blog
            </h1>
            <p className="text-xl text-gray-400 max-w-2xl mx-auto">
              Tips, updates, and insights for digital creators and entrepreneurs
            </p>
          </div>
        </div>
      </section>

      {/* Content */}
      <section className="py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Categories */}
          <div className="flex flex-wrap gap-3 mb-12 justify-center">
            {categories.map((category) => (
              <button
                key={category}
                className="px-4 py-2 rounded-full text-sm font-medium transition-colors bg-gray-800 text-gray-300 hover:bg-teal-500 hover:text-white"
              >
                {category}
              </button>
            ))}
          </div>

          {/* Blog Posts Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {arabicPosts.map((post) => (
              <Link
                key={post.slug}
                href={post.path}
                lang={post.language}
                dir="rtl"
                className="group bg-[#111111] rounded-2xl border border-gray-800 hover:border-teal-500/50 transition-all duration-300 hover:-translate-y-1 overflow-hidden"
              >
                <div className="p-6">
                  <h2 className="text-xl font-semibold text-white mb-2 group-hover:text-teal-400 transition-colors">
                    {post.title}
                  </h2>
                  <p className="text-gray-400 text-sm leading-7 mb-4">
                    {post.description}
                  </p>
                  <div className="flex items-center gap-2 text-sm text-gray-500">
                    <span>{post.author}</span>
                  </div>
                </div>
              </Link>
            ))}
            {blogPosts.map((post) => (
              <Link
                key={post.slug}
                href={`/blog/${post.slug}`}
                className="group bg-[#111111] rounded-2xl border border-gray-800 hover:border-teal-500/50 transition-all duration-300 hover:-translate-y-1 overflow-hidden"
              >
                {/* Featured Image */}
                <div className="relative w-full h-48 bg-gray-800 overflow-hidden">
                  <Image
                    src={post.featuredImage}
                    alt=""
                    aria-hidden="true"
                    fill
                    className="object-cover group-hover:scale-105 transition-transform duration-300"
                    sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                  />
                  <div className="absolute top-3 left-3">
                    <span className="px-3 py-1 rounded-full text-xs font-semibold bg-teal-500/90 text-white">
                      {post.category}
                    </span>
                  </div>
                </div>

                {/* Content */}
                <div className="p-6">
                  <div className="flex items-center gap-3 text-sm text-gray-400 mb-3">
                    <span>{post.date}</span>
                    <span>•</span>
                    <span>{post.readTime}</span>
                  </div>
                  <h2 className="text-xl font-semibold text-white mb-2 group-hover:text-teal-400 transition-colors line-clamp-2">
                    {post.title}
                  </h2>
                  <p className="text-gray-400 text-sm line-clamp-3 mb-4">
                    {post.excerpt}
                  </p>
                  <div className="flex items-center gap-2 text-sm text-gray-500">
                    <span>By {post.author}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}


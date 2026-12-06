import { Option, Schema } from "effect";
import type { PortableTextBlock } from "emdash";
import { defaultLocale, locales } from "peal-ui/lib/site/locales";
import type { Locale } from "peal-ui/lib/site/locales";

import type { EditorialGuide } from "./editorial.ts";
import { blogPath } from "./links.ts";

// SEO, AEO, and machine-readable helpers for peal-blog:
// - canonical URLs & hreflang alternates
// - HTTP Link discovery headers
// - Blog, BlogPosting, TechArticle, FAQPage, and BreadcrumbList JSON-LD
// - PortableText -> Markdown mirrors
// - /blog/sitemap.xml (with explicit lastmod), /blog/rss.xml, and /blog/llms.txt

export const defaultBlogSiteOrigin = "https://peal.social";

export const blogSiteOrigin = (site: string): string => {
  const clean = site.trim().replaceAll(/\/+$/gu, "");

  return clean === "" ? defaultBlogSiteOrigin : clean;
};

export const canonicalBlogUrl = (
  site: string,
  base: string,
  locale: Locale,
  path = ""
): string => `${blogSiteOrigin(site)}${blogPath(base, locale, path)}`;

export interface AlternateLink {
  readonly href: string;
  readonly hreflang: string;
}

export const blogAlternates = (
  site: string,
  base: string,
  pathsByLocale: Partial<Record<Locale, string>>
): readonly AlternateLink[] => {
  const entries: AlternateLink[] = locales.flatMap((locale) => {
    const path = pathsByLocale[locale];

    return path === undefined
      ? []
      : [
          {
            href: canonicalBlogUrl(site, base, locale, path),
            hreflang: locale,
          },
        ];
  });

  const defaultPath = pathsByLocale[defaultLocale];

  if (defaultPath !== undefined) {
    entries.push({
      href: canonicalBlogUrl(site, base, defaultLocale, defaultPath),
      hreflang: "x-default",
    });
  }

  return entries;
};

/** HTTP Link header advertising llms.txt, api-catalog, and optional Markdown mirror. */
export const blogLinkHeader = (site: string, markdownPath?: string): string => {
  const origin = blogSiteOrigin(site);

  const parts = [
    `<${origin}/llms.txt>; rel="describedby"; type="text/plain"`,
    `<${origin}/.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"`,
  ];

  if (markdownPath !== undefined) {
    const cleanPath = markdownPath.startsWith("/")
      ? markdownPath
      : `/${markdownPath}`;

    parts.unshift(
      `<${origin}${cleanPath}>; rel="alternate"; type="text/markdown"`
    );
  }

  return parts.join(", ");
};

interface JsonLdDocument {
  readonly "@context": "https://schema.org";
  readonly "@graph": readonly object[];
}

const safeJsonLd = (payload: JsonLdDocument): string =>
  JSON.stringify(payload).replaceAll("<", String.raw`\u003c`);

/** JSON-LD for /blog/ and /blog/fr/ index pages. */
export const blogIndexJsonLd = (options: {
  readonly base: string;
  readonly description: string;
  readonly locale: Locale;
  readonly site: string;
  readonly title: string;
}): string => {
  const origin = blogSiteOrigin(options.site);
  const url = canonicalBlogUrl(origin, options.base, options.locale);

  return safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Blog",
        description: options.description,
        inLanguage: options.locale,
        name: options.title,
        publisher: {
          "@type": "Organization",
          name: "Peal",
          url: `${origin}/`,
        },
        url,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            item: `${origin}${options.locale === "fr" ? "/fr/" : "/"}`,
            name: "Peal",
            position: 1,
          },
          {
            "@type": "ListItem",
            item: url,
            name: options.title,
            position: 2,
          },
        ],
      },
    ],
  });
};

interface BlogPostingNode {
  readonly "@type": "BlogPosting";
  readonly author: {
    readonly "@type": "Organization";
    readonly name: string;
    readonly url: string;
  };
  readonly dateModified: string;
  readonly datePublished: string;
  readonly description: string;
  readonly headline: string;
  image?: string;
  readonly inLanguage: Locale;
  readonly mainEntityOfPage: string;
  readonly publisher: {
    readonly "@type": "Organization";
    readonly name: string;
    readonly url: string;
  };
  readonly url: string;
}

/** JSON-LD for an EmDash blog post with explicit datePublished & dateModified. */
export const blogPostJsonLd = (options: {
  readonly authorName?: string;
  readonly base: string;
  readonly dateModified: Date;
  readonly datePublished: Date;
  readonly description: string;
  readonly image?: string;
  readonly locale: Locale;
  readonly site: string;
  readonly slug: string;
  readonly title: string;
}): string => {
  const origin = blogSiteOrigin(options.site);
  const blogUrl = canonicalBlogUrl(origin, options.base, options.locale);

  const postUrl = canonicalBlogUrl(
    origin,
    options.base,
    options.locale,
    options.slug
  );

  const posting: BlogPostingNode = {
    "@type": "BlogPosting",
    author: {
      "@type": "Organization",
      name: options.authorName ?? "Peal",
      url: `${origin}/`,
    },
    dateModified: options.dateModified.toISOString(),
    datePublished: options.datePublished.toISOString(),
    description: options.description,
    headline: options.title,
    inLanguage: options.locale,
    mainEntityOfPage: postUrl,
    publisher: {
      "@type": "Organization",
      name: "Peal",
      url: `${origin}/`,
    },
    url: postUrl,
  };

  if (options.image !== undefined) {
    posting.image = options.image;
  }

  return safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      posting,
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            item: `${origin}${options.locale === "fr" ? "/fr/" : "/"}`,
            name: "Peal",
            position: 1,
          },
          {
            "@type": "ListItem",
            item: blogUrl,
            name: "Blog",
            position: 2,
          },
          {
            "@type": "ListItem",
            item: postUrl,
            name: options.title,
            position: 3,
          },
        ],
      },
    ],
  });
};

/** JSON-LD for an editorial guide (TechArticle + FAQPage + BreadcrumbList). */
export const editorialGuideJsonLd = (
  guide: EditorialGuide,
  site: string,
  base: string
): string => {
  const origin = blogSiteOrigin(site);
  const blogUrl = canonicalBlogUrl(origin, base, guide.locale);

  const guideUrl = canonicalBlogUrl(
    origin,
    base,
    guide.locale,
    `guides/${guide.slug}`
  );

  return safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": guide.category === "technical" ? "TechArticle" : "Article",
        author: { "@type": "Organization", name: "Peal", url: `${origin}/` },
        dateModified: guide.dateModified,
        datePublished: guide.datePublished,
        description: guide.description,
        headline: guide.title,
        inLanguage: guide.locale,
        mainEntityOfPage: guideUrl,
        publisher: {
          "@type": "Organization",
          name: "Peal",
          url: `${origin}/`,
        },
        url: guideUrl,
      },
      {
        "@type": "FAQPage",
        mainEntity: guide.faqs.map((faq) => ({
          "@type": "Question",
          acceptedAnswer: {
            "@type": "Answer",
            text: faq.answer,
          },
          name: faq.question,
        })),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            item: `${origin}${guide.locale === "fr" ? "/fr/" : "/"}`,
            name: "Peal",
            position: 1,
          },
          {
            "@type": "ListItem",
            item: blogUrl,
            name: "Blog",
            position: 2,
          },
          {
            "@type": "ListItem",
            item: guideUrl,
            name: guide.title,
            position: 3,
          },
        ],
      },
    ],
  });
};

const PortableTextSpanSchema = Schema.Struct({
  text: Schema.optional(Schema.String),
});

const PortableTextNodeSchema = Schema.Struct({
  children: Schema.optional(Schema.Array(PortableTextSpanSchema)),
  listItem: Schema.optional(Schema.String),
  style: Schema.optional(Schema.String),
});

const decodePortableNode = Schema.decodeUnknownOption(PortableTextNodeSchema, {
  onExcessProperty: "ignore",
});

/** Convert EmDash PortableText blocks to clean Markdown for /blog/<slug>.md. */
export const portableTextToMarkdown = (
  blocks: readonly PortableTextBlock[]
): string => {
  const lines: string[] = [];

  for (const block of blocks) {
    const parsed = decodePortableNode(block);

    if (Option.isNone(parsed)) {
      continue;
    }

    const node = parsed.value;

    const text = (node.children ?? [])
      .map((child) => child.text ?? "")
      .join("")
      .trim();

    if (text === "") {
      continue;
    }

    const style = node.style ?? "normal";

    if (style === "h2") {
      lines.push(`## ${text}`, "");
    } else if (style === "h3") {
      lines.push(`### ${text}`, "");
    } else if (style === "h4") {
      lines.push(`#### ${text}`, "");
    } else if (style === "blockquote") {
      lines.push(`> ${text}`, "");
    } else if (node.listItem === "bullet") {
      lines.push(`- ${text}`);
    } else if (node.listItem === "number") {
      lines.push(`1. ${text}`);
    } else {
      lines.push(text, "");
    }
  }

  return lines.join("\n").trim();
};

export interface SeoPostRecord {
  readonly excerpt: string | undefined;
  readonly locale: Locale;
  readonly publishedAt: Date;
  readonly slug: string;
  readonly title: string;
  readonly updatedAt: Date;
}

const xmlEscape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const isoDateDay = (date: Date): string => date.toISOString().slice(0, 10);

/** Generate /blog/sitemap.xml with explicit <lastmod> on every guide and post. */
export const blogSitemapXml = (options: {
  readonly base: string;
  readonly guides: readonly EditorialGuide[];
  readonly posts: readonly SeoPostRecord[];
  readonly site: string;
}): string => {
  const origin = blogSiteOrigin(options.site);

  const latestGuideDate =
    options.guides
      .map((guide) => guide.dateModified)
      .toSorted()
      .at(-1) ?? "2026-12-06";

  const urls: string[] = [];

  for (const locale of locales) {
    const loc = canonicalBlogUrl(origin, options.base, locale);

    urls.push(
      [
        "  <url>",
        `    <loc>${xmlEscape(loc)}</loc>`,
        `    <lastmod>${latestGuideDate}</lastmod>`,
        "  </url>",
      ].join("\n")
    );
  }

  for (const guide of options.guides) {
    const loc = canonicalBlogUrl(
      origin,
      options.base,
      guide.locale,
      `guides/${guide.slug}`
    );

    urls.push(
      [
        "  <url>",
        `    <loc>${xmlEscape(loc)}</loc>`,
        `    <lastmod>${xmlEscape(guide.dateModified)}</lastmod>`,
        "  </url>",
      ].join("\n")
    );
  }

  for (const post of options.posts) {
    const loc = canonicalBlogUrl(origin, options.base, post.locale, post.slug);

    const lastmod = isoDateDay(
      post.updatedAt > post.publishedAt ? post.updatedAt : post.publishedAt
    );

    urls.push(
      [
        "  <url>",
        `    <loc>${xmlEscape(loc)}</loc>`,
        `    <lastmod>${lastmod}</lastmod>`,
        "  </url>",
      ].join("\n")
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
};

/** Generate /blog/rss.xml combining published posts and editorial guides. */
export const blogRssXml = (options: {
  readonly base: string;
  readonly guides: readonly EditorialGuide[];
  readonly posts: readonly SeoPostRecord[];
  readonly site: string;
}): string => {
  const origin = blogSiteOrigin(options.site);
  const channelLink = canonicalBlogUrl(origin, options.base, "en");

  const items = [
    ...options.posts
      .filter((post) => post.locale === "en")
      .map((post) => ({
        date: post.publishedAt,
        description: post.excerpt ?? post.title,
        link: canonicalBlogUrl(origin, options.base, post.locale, post.slug),
        title: post.title,
      })),
    ...options.guides
      .filter((guide) => guide.locale === "en")
      .map((guide) => ({
        date: new Date(`${guide.datePublished}T00:00:00Z`),
        description: guide.description,
        link: canonicalBlogUrl(
          origin,
          options.base,
          guide.locale,
          `guides/${guide.slug}`
        ),
        title: guide.title,
      })),
  ].toSorted((left, right) => right.date.getTime() - left.date.getTime());

  const itemXml = items.map((item) =>
    [
      "    <item>",
      `      <title>${xmlEscape(item.title)}</title>`,
      `      <link>${xmlEscape(item.link)}</link>`,
      `      <guid isPermaLink="true">${xmlEscape(item.link)}</guid>`,
      `      <pubDate>${item.date.toUTCString()}</pubDate>`,
      `      <description>${xmlEscape(item.description)}</description>`,
      "    </item>",
    ].join("\n")
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    "    <title>Peal Blog</title>",
    `    <link>${xmlEscape(channelLink)}</link>`,
    "    <description>Technical guides, buyer decision matrices, and release updates from Peal.</description>",
    "    <language>en</language>",
    ...itemXml,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
};

/** Generate /blog/llms.txt listing all guides and published posts with .md mirrors. */
export const blogLlmsTxt = (options: {
  readonly base: string;
  readonly guides: readonly EditorialGuide[];
  readonly posts: readonly SeoPostRecord[];
  readonly site: string;
}): string => {
  const origin = blogSiteOrigin(options.site);
  const enGuides = options.guides.filter((guide) => guide.locale === "en");
  const enPosts = options.posts.filter((post) => post.locale === "en");

  return [
    "# Peal Blog",
    "",
    "> Engineering guides, social media API architecture decision matrices, and release notes from Peal. Every technical claim and pricing figure is derived from peal-contract.",
    "",
    `- [Site llms.txt](${origin}/llms.txt): Root product, pricing, and platform index.`,
    `- [Blog RSS](${canonicalBlogUrl(origin, options.base, "en", "rss.xml")}): RSS 2.0 feed.`,
    `- [Blog Sitemap](${canonicalBlogUrl(origin, options.base, "en", "sitemap.xml")}): XML sitemap with lastmod dates.`,
    "",
    "## Guides (Markdown)",
    "",
    ...enGuides.map(
      (guide) =>
        `- [${guide.title}](${canonicalBlogUrl(origin, options.base, "en", `guides/${guide.slug}.md`)}): ${guide.description}`
    ),
    "",
    ...(enPosts.length === 0
      ? []
      : [
          "## Published Posts (Markdown)",
          "",
          ...enPosts.map(
            (post) =>
              `- [${post.title}](${canonicalBlogUrl(origin, options.base, "en", `${post.slug}.md`)}): ${post.excerpt ?? post.title}`
          ),
          "",
        ]),
  ].join("\n");
};

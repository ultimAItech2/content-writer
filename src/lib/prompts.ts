import type { Article, CalendarEntry, Site } from "@/db/schema";

/**
 * The system prompt holds everything that is stable for a site (profile, style guide,
 * examples, output format). It is byte-identical across that site's requests so it
 * can be served from the prompt cache. Anything that changes per article goes in the
 * user message.
 */
export function buildSystemPrompt(site: Site): string {
  const parts: string[] = [];
  parts.push(
    `You write articles for ${site.name} (${site.domain}). The site owner reviews every article before it is published; once approved it appears on the site exactly as you wrote it.`,
  );

  parts.push(
    `<site_profile>
Language: write the whole article in this language: ${site.language}
Audience: ${site.audience || "(not specified)"}
Typical length: about ${site.defaultWordCount} words, unless the brief asks for something else.
</site_profile>`,
  );

  if (site.styleGuide.trim()) {
    parts.push(`<style_guide>\n${site.styleGuide.trim()}\n</style_guide>`);
  }

  if (site.examples.trim()) {
    parts.push(
      `<example_articles>
Published articles from this site. Match their voice, structure and level of detail; do not reuse their content.

${site.examples.trim()}
</example_articles>`,
    );
  }

  parts.push(
    `<output_format>
Return the article as JSON with these fields:
- title: the headline, no trailing period.
- slug: lowercase ASCII words joined by hyphens, based on the primary keyword or title, no leading slash.
- metaDescription: 140–160 characters, written for search results.
- excerpt: one or two sentences for article listings.
- tags: 3–6 short topic tags.
- body: the article in Markdown. Start with the introduction, not the title (the site renders the title separately). Use ## and ### headings for sections.
</output_format>`,
  );

  parts.push(
    `Keep facts accurate. Where a statement depends on a figure you cannot verify (prices, statistics, dates, legal details), phrase it so it stays true or mark it inline as [CHECK: what to verify] so the reviewer can confirm it before approving.`,
  );

  return parts.join("\n\n");
}

function brief(entry: CalendarEntry | null): string {
  if (!entry) return "<brief>\n(No calendar entry — the article was created manually.)\n</brief>";
  const lines = [`Topic: ${entry.topic}`];
  if (entry.keyword) lines.push(`Primary keyword: ${entry.keyword}`);
  if (entry.contentType) lines.push(`Content type: ${entry.contentType}`);
  if (entry.notes) lines.push(`Notes: ${entry.notes}`);
  return `<brief>\n${lines.join("\n")}\n</brief>`;
}

export interface SiteArticleRef {
  title: string;
  slug: string;
  status: Article["status"];
}

function existingArticles(site: Site, refs: SiteArticleRef[]): string {
  const published = refs.filter((r) => r.status === "published");
  const upcoming = refs.filter((r) => r.status !== "published");
  const out: string[] = [];
  if (published.length) {
    out.push(
      `<published_articles>
Already live on the site. Link to two to four of them where it genuinely helps the reader, as Markdown links using these paths. Do not repeat what they already cover.
${published.map((r) => `- ${r.title} — ${site.articlePathPrefix}${r.slug}`).join("\n")}
</published_articles>`,
    );
  }
  if (upcoming.length) {
    out.push(
      `<upcoming_articles>
Written but not live yet. Do not link to them, and do not duplicate their angle.
${upcoming.map((r) => `- ${r.title}`).join("\n")}
</upcoming_articles>`,
    );
  }
  return out.join("\n\n");
}

export function buildGenerateMessage(site: Site, entry: CalendarEntry | null, refs: SiteArticleRef[]): string {
  return [`Write the next article from the content calendar.`, brief(entry), existingArticles(site, refs)]
    .filter(Boolean)
    .join("\n\n");
}

export function buildReviseMessage(
  site: Site,
  entry: CalendarEntry | null,
  article: Article,
  notes: string,
  refs: SiteArticleRef[],
): string {
  const current = JSON.stringify(
    {
      title: article.title,
      slug: article.slug,
      metaDescription: article.metaDescription,
      excerpt: article.excerpt,
      tags: article.tags,
      body: article.body,
    },
    null,
    2,
  );
  return [
    brief(entry),
    existingArticles(site, refs.filter((r) => r.slug !== article.slug)),
    `<current_article>\n${current}\n</current_article>`,
    `<reviewer_feedback>\n${notes}\n</reviewer_feedback>`,
    `Revise the article according to the reviewer's feedback. Keep everything the feedback does not touch. Return the full revised article in the same JSON format.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Content Hub → site CMS ingest route.
 *
 * Copy this file into each Next.js site at the same path:
 *   app/api/content-hub/articles/route.ts
 * then:
 *   1. set HUB_SECRET in the site's environment (copy it from the hub: Site → Settings → Shared secret)
 *   2. fill in `upsertArticle` below so it writes into this site's own CMS/database
 *   3. adjust the paths in `revalidatePath` to where this site renders articles
 *   4. in the hub, set the site's CMS endpoint to https://<this-site>/api/content-hub/articles
 *
 * The hub calls this route once, at the article's publish time. It may call it again with the
 * same `id` (e.g. after a timeout), so `upsertArticle` must insert-or-update by `id`.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";

export interface HubArticle {
  id: string; // stable hub id: use it as the external id in your CMS
  site: string; // hub slug of this site
  title: string;
  slug: string;
  metaDescription: string;
  excerpt: string;
  tags: string[];
  bodyMarkdown: string; // Markdown. Convert to HTML here if your CMS stores HTML (e.g. with `marked`).
  publishedAt: string; // ISO timestamp
}

const MAX_CLOCK_SKEW_SECONDS = 300;

export async function POST(req: Request) {
  const secret = process.env.HUB_SECRET;
  if (!secret) return new Response("HUB_SECRET is not configured", { status: 500 });

  const timestamp = req.headers.get("x-hub-timestamp") ?? "";
  const signature = req.headers.get("x-hub-signature") ?? "";
  const body = await req.text();

  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
    return new Response("Stale or missing timestamp", { status: 401 });
  }
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  const a = Buffer.from(signature, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let article: HubArticle;
  try {
    article = JSON.parse(body) as HubArticle;
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  await upsertArticle(article);

  // Make the new article visible right away on statically rendered / cached pages.
  revalidatePath("/blog");
  revalidatePath(`/blog/${article.slug}`);
  revalidatePath("/sitemap.xml");

  return Response.json({ ok: true });
}

/**
 * Write the article into this site's CMS. Replace the body with your own data access.
 *
 * Example with Prisma:
 *
 *   await prisma.post.upsert({
 *     where: { externalId: article.id },
 *     create: {
 *       externalId: article.id,
 *       title: article.title,
 *       slug: article.slug,
 *       seoDescription: article.metaDescription,
 *       excerpt: article.excerpt,
 *       tags: article.tags,
 *       content: article.bodyMarkdown,
 *       status: "published",
 *       publishedAt: new Date(article.publishedAt),
 *       source: "content-hub",
 *     },
 *     update: {
 *       title: article.title,
 *       slug: article.slug,
 *       seoDescription: article.metaDescription,
 *       excerpt: article.excerpt,
 *       tags: article.tags,
 *       content: article.bodyMarkdown,
 *     },
 *   });
 */
async function upsertArticle(article: HubArticle): Promise<void> {
  throw new Error(`upsertArticle is not implemented yet (article ${article.id})`);
}

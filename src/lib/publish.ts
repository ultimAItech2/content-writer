import { createHmac } from "node:crypto";
import type { Article, Site } from "@/db/schema";

/**
 * The payload every site's CMS receives. The site upserts on `id`, so sending the
 * same article twice (e.g. after a timeout) is harmless.
 */
export interface HubArticlePayload {
  id: string;
  site: string;
  title: string;
  slug: string;
  metaDescription: string;
  excerpt: string;
  tags: string[];
  bodyMarkdown: string;
  publishedAt: string;
}

export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** Push one article into the site's own CMS. Throws on anything but a 2xx response. */
export async function pushToSite(site: Site, article: Article, publishedAt: Date): Promise<void> {
  if (!site.cmsEndpoint) throw new Error(`Site "${site.name}" has no CMS endpoint configured.`);

  const payload: HubArticlePayload = {
    id: article.id,
    site: site.slug,
    title: article.title,
    slug: article.slug,
    metaDescription: article.metaDescription,
    excerpt: article.excerpt,
    tags: article.tags,
    bodyMarkdown: article.body,
    publishedAt: publishedAt.toISOString(),
  };
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const res = await fetch(site.cmsEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-hub-timestamp": timestamp,
      "x-hub-signature": signPayload(site.cmsSecret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`CMS answered ${res.status}: ${text.slice(0, 300)}`);
  }
}

/** Wait between failed publish attempts: 1, 2, 4 … minutes, capped at an hour. */
export function publishRetryDelayMs(attempts: number): number {
  return Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60_000;
}
export const MAX_PUBLISH_ATTEMPTS = 8;

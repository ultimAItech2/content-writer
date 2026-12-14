import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
export const EFFORT = (process.env.CLAUDE_EFFORT || "high") as "low" | "medium" | "high" | "xhigh" | "max";
export const MOCK = process.env.CLAUDE_MOCK === "1";

/** Streaming requests can use a large output budget without hitting HTTP timeouts. */
export const MAX_TOKENS = 64000;

/** Server-side refusal fallback: if a request is declined, the API retries it on a recommended model. */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

let _client: Anthropic | undefined;
export function claude(): Anthropic {
  // Resolves ANTHROPIC_API_KEY (or an `ant auth login` profile) from the environment.
  _client ??= new Anthropic();
  return _client;
}

/** USD per million tokens. Batch requests are billed at 50%. */
const PRICING: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
};

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function costUsd(model: string, usage: UsageLike, batch: boolean): number {
  const p = PRICING[model] ?? PRICING["claude-opus-5-5"];
  const cost =
    (usage.input_tokens * p.input +
      usage.output_tokens * p.output +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000;
  return batch ? cost / 2 : cost;
}

/** What Claude returns for every article. Enforced with structured outputs. */
export const ArticleOutput = z.object({
  title: z.string().min(1),
  slug: z.string().min(1),
  metaDescription: z.string(),
  excerpt: z.string(),
  tags: z.array(z.string()),
  body: z.string().min(1),
});
export type ArticleOutput = z.infer<typeof ArticleOutput>;

export const ARTICLE_JSON_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    slug: { type: "string" },
    metaDescription: { type: "string" },
    excerpt: { type: "string" },
    tags: { type: "array", items: { type: "string" } },
    body: { type: "string" },
  },
  required: ["title", "slug", "metaDescription", "excerpt", "tags", "body"],
  additionalProperties: false,
} as const;

export class GenerationError extends Error {
  constructor(
    message: string,
    /** true when trying again later (e.g. as a live request) may succeed */
    public retryable = false,
  ) {
    super(message);
  }
}

/** Minimal shape shared by Message (batch results) and BetaMessage (live calls). */
interface MessageLike {
  stop_reason: string | null;
  stop_details?: { category?: string | null; explanation?: string | null } | null;
  content: Array<{ type: string; text?: string }>;
}

export function parseArticleMessage(msg: MessageLike): ArticleOutput {
  if (msg.stop_reason === "refusal") {
    const d = msg.stop_details;
    throw new GenerationError(
      `Claude declined this request${d?.category ? ` (${d.category})` : ""}${d?.explanation ? `: ${d.explanation}` : ""}`,
      true,
    );
  }
  if (msg.stop_reason === "max_tokens") {
    throw new GenerationError("The article hit the output token limit before it was finished.");
  }
  const text = msg.content
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new GenerationError("Claude's response was not valid JSON.", true);
  }
  const parsed = ArticleOutput.safeParse(json);
  if (!parsed.success) throw new GenerationError(`Claude's response had the wrong shape: ${parsed.error.message}`, true);
  return parsed.data;
}

export function mockArticle(topic: string, revisionNotes?: string | null): ArticleOutput {
  const slug = topic
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  return {
    title: topic,
    slug,
    metaDescription: `Placeholder meta description for "${topic}" (CLAUDE_MOCK=1).`,
    excerpt: `Placeholder excerpt for "${topic}".`,
    tags: ["placeholder"],
    body:
      `This is a **placeholder article** generated with \`CLAUDE_MOCK=1\`; no API call was made.\n\n` +
      `## Section one\n\nLorem ipsum dolor sit amet.\n\n## Section two\n\nConsectetur adipiscing elit.` +
      (revisionNotes ? `\n\n> Revised per feedback: ${revisionNotes}` : ""),
  };
}

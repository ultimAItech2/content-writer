import type { Article } from "@/db/schema";

const STATUS_LABEL: Record<Article["status"], string> = {
  queued: "Queued",
  writing: "Writing",
  in_review: "In review",
  scheduled: "Scheduled",
  published: "Published",
  rejected: "Rejected",
  failed: "Failed",
};

export function StatusBadge({ article }: { article: Pick<Article, "status" | "jobKind" | "jobMode"> }) {
  let label = STATUS_LABEL[article.status];
  if ((article.status === "queued" || article.status === "writing") && article.jobKind === "revise") label = "Revising";
  else if (article.status === "writing" && article.jobMode === "batch") label = "Writing (batch)";
  return <span className={`badge badge-${article.status}`}>{label}</span>;
}

export type Notice = { notice?: string; error?: string };

export function Flash({ params }: { params: Notice }) {
  return (
    <>
      {params.notice && <p className="flash flash-ok">{params.notice}</p>}
      {params.error && <p className="flash flash-error">{params.error}</p>}
    </>
  );
}

export function countChecks(body: string): number {
  return body.match(/\[CHECK:/g)?.length ?? 0;
}

export function usd(value: number | string | null | undefined): string {
  return `$${Number(value ?? 0).toFixed(2)}`;
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

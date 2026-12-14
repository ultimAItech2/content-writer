import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import Link from "next/link";
import { connection } from "next/server";
import { StatusBadge, countChecks } from "@/components/ui";
import { db } from "@/db";
import { articles, sites, type Article } from "@/db/schema";
import { formatInZone } from "@/lib/slots";

export default async function ReviewQueue({ searchParams }: { searchParams: Promise<{ site?: string }> }) {
  await connection();
  const { site: siteFilter } = await searchParams;
  const allSites = await db.select().from(sites).orderBy(sites.name);
  const siteById = new Map(allSites.map((s) => [s.id, s]));

  const where = (...conds: (SQL | undefined)[]) => and(...conds, siteFilter ? eq(articles.siteId, siteFilter) : undefined);
  const [inReview, inProgress, failed] = await Promise.all([
    db.select().from(articles).where(where(eq(articles.status, "in_review"))).orderBy(asc(articles.updatedAt)),
    db.select().from(articles).where(where(inArray(articles.status, ["queued", "writing"]))).orderBy(asc(articles.createdAt)),
    db.select().from(articles).where(where(eq(articles.status, "failed"))).orderBy(desc(articles.updatedAt)),
  ]);

  const row = (a: Article) => {
    const site = siteById.get(a.siteId)!;
    const checks = countChecks(a.body);
    return (
      <li key={a.id} className="queue-item">
        <div>
          <span className="site-tag">{site.name}</span> <StatusBadge article={a} />
          {checks > 0 && <span className="badge badge-warn">{checks} to verify</span>}
          {a.lastError && a.status === "in_review" && <span className="badge badge-failed">revision failed</span>}
        </div>
        <Link href={`/articles/${a.id}`} className="queue-title">
          {a.title || "(untitled)"}
        </Link>
        {a.excerpt && <p className="muted">{a.excerpt}</p>}
        {a.status === "failed" && <p className="error-text">{a.lastError}</p>}
        <p className="muted small">
          v{a.version} · updated {formatInZone(a.updatedAt, site.timezone)}
        </p>
      </li>
    );
  };

  return (
    <>
      <div className="pagehead">
        <h1>Review queue</h1>
        <form className="inline">
          <select name="site" defaultValue={siteFilter ?? ""}>
            <option value="">All sites</option>
            {allSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button type="submit">Filter</button>
        </form>
      </div>

      <h2>Waiting for your review ({inReview.length})</h2>
      {inReview.length ? <ul className="queue">{inReview.map(row)}</ul> : <p className="muted">Nothing to review.</p>}

      {inProgress.length > 0 && (
        <>
          <h2>Being written ({inProgress.length})</h2>
          <ul className="queue">{inProgress.map(row)}</ul>
        </>
      )}

      {failed.length > 0 && (
        <>
          <h2 id="failed">Failed ({failed.length})</h2>
          <ul className="queue">{failed.map(row)}</ul>
        </>
      )}
    </>
  );
}

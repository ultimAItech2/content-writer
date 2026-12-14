import { and, eq, gte, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import Link from "next/link";
import { connection } from "next/server";
import { usd } from "@/components/ui";
import { db } from "@/db";
import { articles, calendarEntries, generationRuns, sites } from "@/db/schema";
import { formatInZone } from "@/lib/slots";

export default async function Overview() {
  await connection();
  const monthStart = DateTime.now().startOf("month").toJSDate();

  const [allSites, articleCounts, plannedCounts, nextPublish, costs] = await Promise.all([
    db.select().from(sites).orderBy(sites.name),
    db
      .select({ siteId: articles.siteId, status: articles.status, n: sql<number>`count(*)::int` })
      .from(articles)
      .groupBy(articles.siteId, articles.status),
    db
      .select({ siteId: calendarEntries.siteId, n: sql<number>`count(*)::int` })
      .from(calendarEntries)
      .where(eq(calendarEntries.status, "planned"))
      .groupBy(calendarEntries.siteId),
    db
      .select({ siteId: articles.siteId, at: sql<Date>`min(${articles.scheduledAt})` })
      .from(articles)
      .where(eq(articles.status, "scheduled"))
      .groupBy(articles.siteId),
    db
      .select({ siteId: generationRuns.siteId, cost: sql<string>`sum(${generationRuns.costUsd})` })
      .from(generationRuns)
      .where(and(gte(generationRuns.createdAt, monthStart)))
      .groupBy(generationRuns.siteId),
  ]);

  const count = (siteId: string, ...statuses: string[]) =>
    articleCounts.filter((c) => c.siteId === siteId && statuses.includes(c.status)).reduce((s, c) => s + c.n, 0);
  const total = (...statuses: string[]) => articleCounts.filter((c) => statuses.includes(c.status)).reduce((s, c) => s + c.n, 0);
  const totalCost = costs.reduce((s, c) => s + Number(c.cost), 0);

  return (
    <>
      <div className="stats">
        <Link href="/review" className="stat">
          <strong>{total("in_review")}</strong> waiting for review
        </Link>
        <div className="stat">
          <strong>{total("queued", "writing")}</strong> being written
        </div>
        <div className="stat">
          <strong>{total("scheduled")}</strong> scheduled
        </div>
        <Link href="/review#failed" className={`stat ${total("failed") ? "stat-bad" : ""}`}>
          <strong>{total("failed")}</strong> failed
        </Link>
        <div className="stat">
          <strong>{usd(totalCost)}</strong> API cost this month
        </div>
      </div>

      <h1>Sites</h1>
      {allSites.length === 0 ? (
        <p>
          No sites yet. <Link href="/sites/new">Add your first site</Link>.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Site</th>
              <th>Topics left</th>
              <th>Writing</th>
              <th>In review</th>
              <th>Scheduled</th>
              <th>Next publish</th>
              <th>Published</th>
              <th>Auto</th>
              <th>Cost (month)</th>
            </tr>
          </thead>
          <tbody>
            {allSites.map((s) => {
              const next = nextPublish.find((n) => n.siteId === s.id)?.at;
              return (
                <tr key={s.id}>
                  <td>
                    <Link href={`/sites/${s.id}`}>
                      <strong>{s.name}</strong>
                    </Link>
                    <div className="muted small">{s.domain}</div>
                  </td>
                  <td>{plannedCounts.find((p) => p.siteId === s.id)?.n ?? 0}</td>
                  <td>{count(s.id, "queued", "writing")}</td>
                  <td>
                    <Link href={`/review?site=${s.id}`}>{count(s.id, "in_review")}</Link>
                  </td>
                  <td>{count(s.id, "scheduled")}</td>
                  <td className="nowrap">{next ? formatInZone(new Date(next), s.timezone) : "—"}</td>
                  <td>{count(s.id, "published")}</td>
                  <td>{s.autoEnabled ? `${s.autoRunTime}` : "off"}</td>
                  <td>{usd(costs.find((c) => c.siteId === s.id)?.cost)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

import { and, asc, desc, eq, gte, ne, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { importCalendarAction, restoreEntryAction, skipEntryAction, writeNextAction } from "@/app/actions";
import { Flash, StatusBadge, WEEKDAYS, usd, type Notice } from "@/components/ui";
import { db } from "@/db";
import { articles, calendarEntries, generationRuns, sites, type Article } from "@/db/schema";
import { formatInZone, upcomingSlots } from "@/lib/slots";

export default async function SitePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Notice> }) {
  await connection();
  const { id } = await params;
  const site = await db.query.sites.findFirst({ where: eq(sites.id, id) });
  if (!site) notFound();

  const [entries, siteArticles, [{ cost }]] = await Promise.all([
    db.select().from(calendarEntries).where(eq(calendarEntries.siteId, id)).orderBy(asc(calendarEntries.position)),
    db
      .select()
      .from(articles)
      .where(and(eq(articles.siteId, id), ne(articles.status, "rejected")))
      .orderBy(desc(articles.updatedAt)),
    db
      .select({ cost: sql<string>`coalesce(sum(${generationRuns.costUsd}), 0)` })
      .from(generationRuns)
      .where(and(eq(generationRuns.siteId, id), gte(generationRuns.createdAt, DateTime.now().startOf("month").toJSDate()))),
  ]);

  const articleByEntry = new Map<string, Article>();
  for (const a of [...siteArticles].reverse()) if (a.calendarEntryId) articleByEntry.set(a.calendarEntryId, a);
  const planned = entries.filter((e) => e.status === "planned").length;

  // Upcoming schedule: the next open slots merged with what's already scheduled.
  const scheduled = siteArticles.filter((a) => a.status === "scheduled" && a.scheduledAt);
  const byTime = new Map(scheduled.map((a) => [a.scheduledAt!.getTime(), a]));
  const times = new Set<number>(byTime.keys());
  let n = 0;
  for (const slot of upcomingSlots(site, new Date())) {
    times.add(slot.getTime());
    if (++n >= 12) break;
  }
  const schedule = [...times].sort((a, b) => a - b).slice(0, Math.max(12, scheduled.length));

  const rhythm = `${site.publishDays.map((d) => WEEKDAYS[d - 1]).join(", ")} at ${site.publishTimes.join(", ")} (${site.timezone})`;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{site.name}</h1>
          <p className="muted">
            {site.domain} · publishes {rhythm} · automatic writing {site.autoEnabled ? `on at ${site.autoRunTime}, buffer ${site.bufferSize}` : "off"} ·{" "}
            {usd(cost)} this month
          </p>
        </div>
        <Link href={`/sites/${site.id}/settings`} className="button">
          Settings
        </Link>
      </div>
      <Flash params={await searchParams} />
      {!site.cmsEndpoint && <p className="flash flash-error">No CMS endpoint set yet. Articles can be written and approved, but not published.</p>}

      <div className="cols">
        <section className="card">
          <h2>Write articles now</h2>
          <p className="muted">{planned} planned topics left in the calendar.</p>
          <form action={writeNextAction} className="inline">
            <input type="hidden" name="siteId" value={site.id} />
            <label>
              Next
              <input name="count" type="number" min={1} max={50} defaultValue={3} className="narrow" />
              topics
            </label>
            <select name="mode" defaultValue="live">
              <option value="live">now (a few minutes)</option>
              <option value="batch">batch (half price, ~1 hour)</option>
            </select>
            <button type="submit" className="primary" disabled={!planned}>
              Write
            </button>
          </form>
        </section>

        <section className="card">
          <h2>Upcoming schedule</h2>
          <table>
            <tbody>
              {schedule.map((t) => {
                const a = byTime.get(t);
                return (
                  <tr key={t}>
                    <td className="nowrap">{formatInZone(new Date(t), site.timezone)}</td>
                    <td>{a ? <Link href={`/articles/${a.id}`}>{a.title}</Link> : <span className="muted">open</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>

      <section className="card">
        <h2>Content calendar</h2>
        <details open={!entries.length}>
          <summary>Import topics (CSV)</summary>
          <form action={importCalendarAction} className="stack">
            <input type="hidden" name="siteId" value={site.id} />
            <p className="hint">
              Header row with a <code>topic</code> column; optional <code>keyword</code>, <code>content_type</code>, <code>notes</code>. Rows
              are added after the existing topics, in file order, and that order is the writing order. Other columns (such as a date) are
              ignored. Comma or semicolon separated.
            </p>
            <input type="file" name="file" accept=".csv,text/csv" />
            <textarea name="csv" rows={6} placeholder={"topic,keyword,content_type,notes\nHow to prune roses,prune roses,how-to,Focus on beginners"} />
            <div>
              <button type="submit">Import</button>
            </div>
          </form>
        </details>
        {entries.length > 0 && (
          <table className="calendar">
            <thead>
              <tr>
                <th>#</th>
                <th>Topic</th>
                <th>Keyword</th>
                <th>Type</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const a = articleByEntry.get(e.id);
                return (
                  <tr key={e.id} className={e.status === "skipped" ? "dim" : ""}>
                    <td>{e.position}</td>
                    <td>
                      {e.topic}
                      {e.notes && <div className="muted small">{e.notes}</div>}
                    </td>
                    <td>{e.keyword}</td>
                    <td>{e.contentType}</td>
                    <td>
                      {a && e.status !== "planned" && e.status !== "skipped" ? (
                        <Link href={`/articles/${a.id}`}>
                          <StatusBadge article={a} />
                        </Link>
                      ) : (
                        <span className="muted">{e.status}</span>
                      )}
                    </td>
                    <td>
                      {e.status === "planned" && (
                        <form action={skipEntryAction}>
                          <input type="hidden" name="siteId" value={site.id} />
                          <input type="hidden" name="entryId" value={e.id} />
                          <button type="submit" className="link">
                            skip
                          </button>
                        </form>
                      )}
                      {e.status === "skipped" && (
                        <form action={restoreEntryAction}>
                          <input type="hidden" name="siteId" value={site.id} />
                          <input type="hidden" name="entryId" value={e.id} />
                          <button type="submit" className="link">
                            restore
                          </button>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

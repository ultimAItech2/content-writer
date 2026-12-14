import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import ReactMarkdown from "react-markdown";
import { reviewAction, scheduleAction } from "@/app/actions";
import { Flash, StatusBadge, countChecks, type Notice } from "@/components/ui";
import { db } from "@/db";
import { articleVersions, articles, calendarEntries, sites } from "@/db/schema";
import { formatInZone, toLocalInputValue } from "@/lib/slots";

export default async function ArticlePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Notice> }) {
  await connection();
  const { id } = await params;
  const a = await db.query.articles.findFirst({ where: eq(articles.id, id) });
  if (!a) notFound();
  const site = (await db.query.sites.findFirst({ where: eq(sites.id, a.siteId) }))!;
  const entry = a.calendarEntryId ? await db.query.calendarEntries.findFirst({ where: eq(calendarEntries.id, a.calendarEntryId) }) : null;
  const versions = await db.select().from(articleVersions).where(eq(articleVersions.articleId, id)).orderBy(desc(articleVersions.version));

  const editable = a.status === "in_review" || a.status === "scheduled";
  const checks = countChecks(a.body);

  return (
    <>
      <p className="crumbs">
        <Link href={`/sites/${site.id}`}>← {site.name}</Link> · <Link href="/review">Review queue</Link>
      </p>
      <div className="pagehead">
        <div>
          <h1>{a.title || "(untitled)"}</h1>
          <p className="muted">
            <StatusBadge article={a} /> v{a.version}
            {a.scheduledAt && a.status === "scheduled" && <> · publishes {formatInZone(a.scheduledAt, site.timezone)}</>}
            {a.publishedAt && <> · published {formatInZone(a.publishedAt, site.timezone)}</>}
          </p>
        </div>
      </div>
      <Flash params={await searchParams} />
      {a.lastError && <p className="flash flash-error">{a.lastError}</p>}
      {(a.status === "queued" || a.status === "writing") && (
        <p className="flash flash-ok">
          {a.jobKind === "revise" ? "Claude is revising this article with your notes." : "Claude is writing this article."} Refresh in a few
          minutes.
        </p>
      )}

      {entry && (
        <section className="card brief">
          <strong>Brief:</strong> #{entry.position} {entry.topic}
          {entry.keyword && <> · keyword: {entry.keyword}</>}
          {entry.contentType && <> · {entry.contentType}</>}
          {entry.notes && <div className="muted">{entry.notes}</div>}
        </section>
      )}

      {a.status === "scheduled" && (
        <section className="card">
          <h2>Schedule</h2>
          <form action={scheduleAction} className="inline">
            <input type="hidden" name="id" value={a.id} />
            <input type="hidden" name="timezone" value={site.timezone} />
            <input type="datetime-local" name="at" defaultValue={toLocalInputValue(a.scheduledAt, site.timezone)} />
            <span className="muted small">{site.timezone}</span>
            <button type="submit" name="intent" value="reschedule">
              Move
            </button>
            <button type="submit" name="intent" value="unschedule">
              Unschedule (back to review)
            </button>
            <button type="submit" name="intent" value="publish_now" className="primary">
              Publish now
            </button>
          </form>
        </section>
      )}

      {a.status === "failed" && (
        <form action={scheduleAction} className="card">
          <input type="hidden" name="id" value={a.id} />
          <input type="hidden" name="timezone" value={site.timezone} />
          <button type="submit" name="intent" value="retry" className="primary">
            Retry {a.scheduledAt ? "publishing" : "writing"}
          </button>
        </form>
      )}

      {a.version > 0 && (
        <div className="review">
          <form action={reviewAction} className="stack editor" id="review-form">
            <input type="hidden" name="id" value={a.id} />
            <input type="hidden" name="timezone" value={site.timezone} />
            <fieldset disabled={!editable}>
              <label>
                Title
                <input name="title" defaultValue={a.title} required />
              </label>
              <div className="grid2">
                <label>
                  Slug
                  <input name="slug" defaultValue={a.slug} required pattern="[a-z0-9-]+" />
                </label>
                <label>
                  Tags (comma-separated)
                  <input name="tags" defaultValue={a.tags.join(", ")} />
                </label>
              </div>
              <label>
                Meta description <span className="muted small">({a.metaDescription.length} characters)</span>
                <textarea name="metaDescription" rows={2} defaultValue={a.metaDescription} />
              </label>
              <label>
                Excerpt
                <textarea name="excerpt" rows={2} defaultValue={a.excerpt} />
              </label>
              <label>
                Body (Markdown)
                <textarea name="body" rows={28} defaultValue={a.body} className="mono" />
              </label>
              <div className="actions">
                <button type="submit" name="intent" value="save">
                  Save edits
                </button>
                {a.status === "in_review" && (
                  <button type="submit" name="intent" value="approve" className="primary">
                    Approve &amp; schedule
                  </button>
                )}
              </div>
              {checks > 0 && a.status === "in_review" && (
                <p className="flash flash-warn">
                  The article contains {checks} [CHECK: …] marker{checks === 1 ? "" : "s"}. Verify and remove them before approving.
                </p>
              )}

              {a.status === "in_review" && (
                <>
                  <label>
                    Request changes
                    <textarea name="notes" rows={4} placeholder="What should Claude change? e.g. shorter intro, add a section on costs, less formal tone" />
                  </label>
                  <div className="actions">
                    <button type="submit" name="intent" value="revise">
                      Send back for revision
                    </button>
                    <span className="spacer" />
                    <button type="submit" name="intent" value="reject_return" className="danger">
                      Reject (rewrite topic later)
                    </button>
                    <button type="submit" name="intent" value="reject_skip" className="danger">
                      Reject &amp; skip topic
                    </button>
                  </div>
                </>
              )}
            </fieldset>
          </form>

          <article className="preview">
            <p className="muted small">Preview (saved version)</p>
            <h1>{a.title}</h1>
            <ReactMarkdown>{a.body}</ReactMarkdown>
          </article>

          {editable && (
            <div className="mobile-bar">
              <a href="#review-form" className="button">
                Edit
              </a>
              {a.status === "in_review" ? (
                <button type="submit" form="review-form" name="intent" value="approve" className="primary">
                  Approve &amp; schedule
                </button>
              ) : (
                <button type="submit" form="review-form" name="intent" value="save" className="primary">
                  Save edits
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {versions.length > 0 && (
        <section className="card">
          <h2>Versions</h2>
          <table>
            <tbody>
              {versions.map((v) => (
                <tr key={v.id}>
                  <td>v{v.version}</td>
                  <td>{{ ai: "Written by Claude", ai_revision: "Revised by Claude", manual_edit: "Your edit" }[v.source]}</td>
                  <td>{v.feedback && <span className="muted">“{v.feedback}”</span>}</td>
                  <td className="nowrap">{formatInZone(v.createdAt, site.timezone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

"use server";

import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { IANAZone } from "luxon";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { sites } from "@/db/schema";
import {
  UserError,
  approve,
  importCalendar,
  publishNow,
  queueFromCalendar,
  reject,
  requestChanges,
  reschedule,
  restoreCalendarEntry,
  retry,
  saveEdits,
  skipCalendarEntry,
  unschedule,
} from "@/lib/jobs";
import { formatInZone, parseLocalInSiteZone } from "@/lib/slots";

/** Run an action, then come back to `path` with a notice or error message. */
async function run(path: string, fn: () => Promise<string | void>): Promise<never> {
  let target: string;
  try {
    const msg = await fn();
    target = withParam(path, "notice", msg || "Saved.");
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    target = withParam(path, "error", err.message);
  }
  revalidatePath("/", "layout");
  redirect(target);
}

function withParam(path: string, key: string, value: string) {
  return `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}

/** Form value, trimmed, with browser CRLF line breaks normalised to LF. */
const str = (fd: FormData, key: string) =>
  String(fd.get(key) ?? "")
    .replace(/\r\n/g, "\n")
    .trim();

// ---------------------------------------------------------------- sites

function parseSiteForm(fd: FormData) {
  const name = str(fd, "name");
  const slug = str(fd, "slug").toLowerCase();
  const timezone = str(fd, "timezone") || "Europe/Berlin";
  const publishTimes = str(fd, "publishTimes")
    .split(/[,\s]+/)
    .filter(Boolean);
  const publishDays = fd.getAll("publishDays").map(Number).filter((d) => d >= 1 && d <= 7);
  const autoRunTime = str(fd, "autoRunTime") || "06:00";

  if (!name) throw new UserError("Name is required.");
  if (!/^[a-z0-9-]+$/.test(slug)) throw new UserError("Slug may only contain lowercase letters, digits and hyphens.");
  if (!IANAZone.isValidZone(timezone)) throw new UserError(`"${timezone}" is not a valid timezone (e.g. Europe/Berlin).`);
  for (const t of [...publishTimes, autoRunTime]) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new UserError(`"${t}" is not a time in HH:mm format.`);
  }
  const cmsEndpoint = str(fd, "cmsEndpoint");
  if (cmsEndpoint && !/^https?:\/\//.test(cmsEndpoint)) throw new UserError("CMS endpoint must be a full URL.");

  return {
    name,
    slug,
    domain: str(fd, "domain"),
    language: str(fd, "language") || "en",
    audience: str(fd, "audience"),
    styleGuide: str(fd, "styleGuide"),
    examples: str(fd, "examples"),
    defaultWordCount: Number(str(fd, "defaultWordCount")) || 1200,
    articlePathPrefix: str(fd, "articlePathPrefix") || "/blog/",
    timezone,
    publishDays: publishDays.sort(),
    publishTimes: publishTimes.sort(),
    autoEnabled: fd.get("autoEnabled") === "on",
    autoRunTime,
    bufferSize: Math.max(1, Number(str(fd, "bufferSize")) || 3),
    cmsEndpoint,
  };
}

export async function createSiteAction(fd: FormData) {
  let id: string;
  try {
    const values = parseSiteForm(fd);
    const existing = await db.query.sites.findFirst({ where: eq(sites.slug, values.slug) });
    if (existing) throw new UserError(`A site with slug "${values.slug}" already exists.`);
    const [row] = await db
      .insert(sites)
      .values({ ...values, cmsSecret: randomBytes(32).toString("hex") })
      .returning({ id: sites.id });
    id = row.id;
  } catch (err) {
    if (err instanceof UserError) redirect(withParam("/sites/new", "error", err.message));
    throw err;
  }
  revalidatePath("/", "layout");
  redirect(withParam(`/sites/${id}`, "notice", "Site created. Import its content calendar next."));
}

export async function updateSiteAction(fd: FormData) {
  const id = str(fd, "id");
  await run(`/sites/${id}/settings`, async () => {
    const values = parseSiteForm(fd);
    await db.update(sites).set(values).where(eq(sites.id, id));
    return "Settings saved.";
  });
}

export async function rotateSecretAction(fd: FormData) {
  const id = str(fd, "id");
  await run(`/sites/${id}/settings`, async () => {
    await db.update(sites).set({ cmsSecret: randomBytes(32).toString("hex") }).where(eq(sites.id, id));
    return "New secret generated. Update HUB_SECRET on the site, or publishing will fail.";
  });
}

// ---------------------------------------------------------------- calendar & writing

export async function importCalendarAction(fd: FormData) {
  const siteId = str(fd, "siteId");
  await run(`/sites/${siteId}`, async () => {
    const file = fd.get("file");
    let csv = str(fd, "csv");
    if (file instanceof File && file.size > 0) csv = await file.text();
    if (!csv) throw new UserError("Paste the CSV or choose a file.");
    const n = await importCalendar(siteId, csv);
    return `Imported ${n} topic${n === 1 ? "" : "s"} into the calendar.`;
  });
}

export async function writeNextAction(fd: FormData) {
  const siteId = str(fd, "siteId");
  const count = Math.min(50, Math.max(1, Number(str(fd, "count")) || 1));
  const mode = str(fd, "mode") === "batch" ? "batch" : "live";
  await run(`/sites/${siteId}`, async () => {
    const n = await queueFromCalendar(siteId, count, mode);
    if (!n) throw new UserError("No planned topics left in the calendar.");
    return mode === "live"
      ? `Writing ${n} article${n === 1 ? "" : "s"} now. They'll appear in the review queue in a few minutes.`
      : `Sent ${n} article${n === 1 ? "" : "s"} to the batch queue. They'll appear in the review queue within about an hour.`;
  });
}

export async function skipEntryAction(fd: FormData) {
  await run(`/sites/${str(fd, "siteId")}`, async () => {
    await skipCalendarEntry(str(fd, "entryId"));
    return "Topic skipped.";
  });
}

export async function restoreEntryAction(fd: FormData) {
  await run(`/sites/${str(fd, "siteId")}`, async () => {
    await restoreCalendarEntry(str(fd, "entryId"));
    return "Topic restored.";
  });
}

// ---------------------------------------------------------------- review

export async function reviewAction(fd: FormData) {
  const id = str(fd, "id");
  const intent = str(fd, "intent");
  const timezone = str(fd, "timezone");
  await run(`/articles/${id}`, async () => {
    let edited = false;
    if (fd.has("body")) {
      edited = await saveEdits(id, {
        title: str(fd, "title"),
        slug: str(fd, "slug"),
        metaDescription: str(fd, "metaDescription"),
        excerpt: str(fd, "excerpt"),
        tags: str(fd, "tags")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        body: str(fd, "body"),
      });
    }
    switch (intent) {
      case "save":
        return edited ? "Edits saved." : "No changes to save.";
      case "approve": {
        const slot = await approve(id);
        return `Approved. Scheduled for ${formatInZone(slot, timezone)}.`;
      }
      case "revise":
        await requestChanges(id, str(fd, "notes"));
        return "Sent back to Claude with your notes. The revision will be back in the review queue in a few minutes.";
      case "reject_return":
        await reject(id, true);
        return "Rejected. The topic is back in the calendar and will be written again.";
      case "reject_skip":
        await reject(id, false);
        return "Rejected. The topic was skipped.";
      default:
        throw new UserError("Unknown action.");
    }
  });
}

export async function scheduleAction(fd: FormData) {
  const id = str(fd, "id");
  const intent = str(fd, "intent");
  const timezone = str(fd, "timezone");
  await run(`/articles/${id}`, async () => {
    switch (intent) {
      case "reschedule": {
        const at = parseLocalInSiteZone(str(fd, "at"), timezone);
        if (!at) throw new UserError("Pick a date and time.");
        await reschedule(id, at);
        return `Moved to ${formatInZone(at, timezone)}.`;
      }
      case "unschedule":
        await unschedule(id);
        return "Unscheduled. The article is back in review.";
      case "publish_now":
        if (!(await publishNow(id))) throw new UserError("Publishing failed. See the error above; the worker will retry.");
        return "Published.";
      case "retry":
        await retry(id);
        return "Retrying.";
      default:
        throw new UserError("Unknown action.");
    }
  });
}

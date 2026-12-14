import { DateTime } from "luxon";
import type { Site } from "@/db/schema";

/** Don't hand out a slot that starts sooner than this, so there's time to change your mind. */
export const SLOT_LEAD_MINUTES = 10;

type RhythmFields = Pick<Site, "timezone" | "publishDays" | "publishTimes">;

/** Publishing slots of a site from `from` onwards, in chronological order. */
export function* upcomingSlots(site: RhythmFields, from: Date, maxDays = 730): Generator<Date> {
  const times = [...site.publishTimes]
    .map((t) => {
      const [h, m] = t.split(":").map(Number);
      return { h, m };
    })
    .filter((t) => Number.isInteger(t.h) && Number.isInteger(t.m))
    .sort((a, b) => a.h * 60 + a.m - (b.h * 60 + b.m));
  if (!times.length || !site.publishDays.length) return;

  const start = DateTime.fromJSDate(from, { zone: site.timezone }).startOf("day");
  for (let d = 0; d < maxDays; d++) {
    const day = start.plus({ days: d });
    if (!site.publishDays.includes(day.weekday)) continue;
    for (const { h, m } of times) {
      const slot = day.set({ hour: h, minute: m, second: 0, millisecond: 0 });
      if (slot.toMillis() > from.getTime()) yield slot.toJSDate();
    }
  }
}

/** The earliest slot that no scheduled article of this site occupies yet. */
export function nextOpenSlot(site: RhythmFields, taken: Date[], now = new Date()): Date | null {
  const takenMs = new Set(taken.map((d) => d.getTime()));
  const from = new Date(now.getTime() + SLOT_LEAD_MINUTES * 60_000);
  for (const slot of upcomingSlots(site, from)) {
    if (!takenMs.has(slot.getTime())) return slot;
  }
  return null;
}

/** Interpret a `datetime-local` value (no timezone) in the site's timezone. */
export function parseLocalInSiteZone(value: string, timezone: string): Date | null {
  const dt = DateTime.fromISO(value, { zone: timezone });
  return dt.isValid ? dt.toJSDate() : null;
}

export function formatInZone(date: Date | null | undefined, timezone: string, fmt = "ccc d LLL yyyy, HH:mm"): string {
  if (!date) return "—";
  return DateTime.fromJSDate(date, { zone: timezone }).toFormat(fmt);
}

export function toLocalInputValue(date: Date | null | undefined, timezone: string): string {
  if (!date) return "";
  return DateTime.fromJSDate(date, { zone: timezone }).toFormat("yyyy-LL-dd'T'HH:mm");
}

export function localNow(timezone: string) {
  const now = DateTime.now().setZone(timezone);
  return { date: now.toISODate()!, time: now.toFormat("HH:mm") };
}

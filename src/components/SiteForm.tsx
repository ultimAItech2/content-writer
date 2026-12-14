import type { Site } from "@/db/schema";
import { WEEKDAYS } from "./ui";

type Defaults = Partial<Site>;

/** Shared by "Add site" and "Site settings". Validation is mostly done in the browser so nothing typed is lost. */
export function SiteForm({ site, action, submitLabel }: { site?: Defaults; action: (fd: FormData) => Promise<void>; submitLabel: string }) {
  const s: Defaults = site ?? {};
  const days = s.publishDays ?? [1, 3, 5];
  return (
    <form action={action} className="stack">
      {s.id && <input type="hidden" name="id" value={s.id} />}

      <fieldset>
        <legend>Site</legend>
        <div className="grid3">
          <label>
            Name
            <input name="name" required defaultValue={s.name} placeholder="My Garden Blog" />
          </label>
          <label>
            Slug
            <input name="slug" required pattern="[a-z0-9-]+" defaultValue={s.slug} placeholder="garden-blog" title="lowercase letters, digits, hyphens" />
          </label>
          <label>
            Domain
            <input name="domain" required defaultValue={s.domain} placeholder="example.com" />
          </label>
          <label>
            Language
            <input name="language" defaultValue={s.language ?? "en"} placeholder="en, de, German …" />
          </label>
          <label>
            Typical length (words)
            <input name="defaultWordCount" type="number" min={200} step={50} defaultValue={s.defaultWordCount ?? 1200} />
          </label>
          <label>
            Article URL prefix
            <input name="articlePathPrefix" defaultValue={s.articlePathPrefix ?? "/blog/"} title="Used for internal links: prefix + slug" />
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Writing profile</legend>
        <label>
          Audience
          <textarea name="audience" rows={3} defaultValue={s.audience} placeholder="Who reads this site, what they already know, what they come for." />
        </label>
        <label>
          Style guide
          <textarea
            name="styleGuide"
            rows={12}
            defaultValue={s.styleGuide}
            placeholder="Voice and tone, formatting rules, words to use or avoid, how to structure articles, calls to action… Paste the instructions from your current writer here."
          />
        </label>
        <label>
          Example articles
          <textarea
            name="examples"
            rows={12}
            defaultValue={s.examples}
            placeholder="Paste 2–3 of your best published articles. They're the strongest signal for voice."
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>Publishing rhythm</legend>
        <div className="days">
          {WEEKDAYS.map((d, i) => (
            <label key={d} className="check">
              <input type="checkbox" name="publishDays" value={i + 1} defaultChecked={days.includes(i + 1)} /> {d}
            </label>
          ))}
        </div>
        <div className="grid3">
          <label>
            Times (comma-separated, HH:mm)
            <input
              name="publishTimes"
              required
              defaultValue={(s.publishTimes ?? ["09:00"]).join(", ")}
              pattern="\s*([01]\d|2[0-3]):[0-5]\d(\s*,\s*([01]\d|2[0-3]):[0-5]\d)*\s*"
            />
          </label>
          <label>
            Timezone
            <input name="timezone" required defaultValue={s.timezone ?? "Europe/Berlin"} />
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Automatic writing</legend>
        <label className="check">
          <input type="checkbox" name="autoEnabled" defaultChecked={s.autoEnabled ?? false} /> Write automatically every day
        </label>
        <div className="grid3">
          <label>
            Run at (site time)
            <input name="autoRunTime" type="time" defaultValue={s.autoRunTime ?? "06:00"} />
          </label>
          <label>
            Keep this many articles ahead
            <input name="bufferSize" type="number" min={1} max={30} defaultValue={s.bufferSize ?? 3} />
          </label>
        </div>
        <p className="hint">
          At the run time, the hub counts this site&apos;s articles that are written but not live yet (queued, writing, in review, scheduled) and
          writes the next calendar topics until that number reaches the buffer. Automatic runs use the Batch API at half price, so the articles
          arrive in the review queue within about an hour.
        </p>
      </fieldset>

      <fieldset>
        <legend>CMS connection</legend>
        <label>
          CMS endpoint
          <input name="cmsEndpoint" type="url" defaultValue={s.cmsEndpoint} placeholder="https://example.com/api/content-hub/articles" />
        </label>
        <p className="hint">
          The URL of the ingest route you add to the site (see <code>site-integration/</code> in the repo). Approved articles are sent there at
          their publish time.
        </p>
      </fieldset>

      <div>
        <button type="submit" className="primary">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

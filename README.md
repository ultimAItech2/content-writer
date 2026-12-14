# Content Hub

One place to write, review and publish AI-written articles for all your websites.
Each site is a profile (voice, audience, publishing rhythm, CMS connection); the writing
engine, review queue, scheduler and publisher are shared. Adding a site means filling in a
form and adding one API route to that site, with no new writer code.

```
 Content calendar (CSV, per site, in writing order)
        │  import
        ▼
   PLANNED ──► QUEUED ──► WRITING ──► IN REVIEW ──► SCHEDULED ──► PUBLISHED
                 ▲   ▲                  │   │       (next open      (pushed into the
   automatic ────┘   │                  │   │        slot)           site's own CMS)
   (daily, batch)    │   request changes│   └─ reject → topic back to calendar, or skipped
   manual "Write" ───┘   + your notes   ▼
                                    REVISING ──► back to IN REVIEW
```

- **Two ways to write:** automatically once a day per site (keeps a buffer of N articles ahead,
  via the Batch API at half price), or on demand ("write the next 3 now").
- **Nothing goes live unreviewed.** You edit, request a revision with notes, approve or reject.
- **Approve → next open slot.** Each site has publishing days/times; approving takes the
  earliest free slot. You can move, unschedule or publish immediately.
- **Publishing pushes into each site's own CMS** at the slot time (signed request, retried
  with back-off if the site is down).
- **Android app** (`android/`): the same review screens as an installable app (.aab).

## Repository layout

| Path | What |
|---|---|
| `src/app/` | Dashboard (Next.js): sites, calendar, review queue, article editor, login |
| `src/lib/prompts.ts` | The prompts. The site profile goes in a cached system prompt |
| `src/lib/generate.ts` | Claude calls: live (streaming) and batch, revisions, cost logging |
| `src/lib/jobs.ts` | State changes: queue, approve, revise, reject, schedule, publish, daily auto-run |
| `src/lib/slots.ts` | Publishing slots from each site's days/times/timezone |
| `src/lib/publish.ts` | Signed push to a site's CMS |
| `src/worker/index.ts` | Background worker (publishing, auto-writing, jobs, batches) |
| `src/db/schema.ts` | Database schema (Drizzle/Postgres); migrations in `drizzle/` |
| `site-integration/` | The route to copy into each Next.js site |
| `android/` | Android app (Trusted Web Activity) |
| `deploy/`, `ecosystem.config.cjs` | nginx and pm2 config for EC2 |

## Run it locally

```bash
cp .env.example .env          # set CLAUDE_MOCK=1 to test without API calls
docker compose up -d db       # or point DATABASE_URL at any Postgres 14+
npm install
npm run db:migrate
npm run dev                   # dashboard on http://localhost:3000
npm run worker                # in a second terminal
```

With `CLAUDE_MOCK=1` every article is a placeholder and nothing is billed. That lets you click through
the whole flow. `npm run mock-cms` starts a fake site CMS on :4000 that verifies signatures and
prints what it receives (set the site's CMS endpoint to `http://localhost:4000/api/content-hub/articles`
and start it with `HUB_SECRET=<the site's secret>`).

## Adding a website

1. **Hub → Add site.** Fill in the profile. The style guide and 2–3 example articles matter most;
   paste in the instructions from that site's current writer. Set publishing days/times and timezone.
2. **Import the calendar** on the site page (CSV, see below).
3. **Connect the site's CMS:** copy `site-integration/app/api/content-hub/articles/route.ts` into the
   site, implement `upsertArticle` against its CMS (the file shows a Prisma example), set
   `HUB_SECRET` on the site (from Hub → site → Settings → Shared secret), deploy, and enter the
   route's URL as the site's CMS endpoint.
4. Optionally switch on **automatic writing** in the site's settings.

The site receives: `id, site, title, slug, metaDescription, excerpt, tags, bodyMarkdown, publishedAt`.
It must insert-or-update by `id` (a retry may send the same article twice).

### Calendar CSV

Header row with a `topic` column (also accepted: `title`, `thema`, `titel`). Optional: `keyword`,
`content_type`/`type`, `notes`/`brief`. Other columns (e.g. a planned date) are ignored. Row order is
writing order. Comma or semicolon separated (Excel/German exports work as-is).

```csv
topic;keyword;content_type;notes
Rosen richtig schneiden;rosen schneiden;how-to;Für Anfänger, mit Werkzeugliste
Tomaten im Topf;tomaten topf;guide;
```

## Daily use

- **Review queue** (`/review`): everything waiting for you, across all sites. `[CHECK: …]` markers
  are places where Claude wants a fact verified; the editor warns before you approve.
- **Article page:** preview, edit (each save is a version), *Approve & schedule*, *Send back for
  revision* with notes, *Reject* (topic goes back to the calendar or is skipped).
- **Site page:** *Write next N* (now, or batch at half price), upcoming slots, calendar status.
- **Overview** (`/`): per-site counts, next publish time, API cost this month.

### Automatic writing

At each site's run time the worker counts that site's articles that are written but not live
(queued + writing + in review + scheduled) and writes the next calendar topics until the count
reaches the site's buffer. These go through the Message Batches API (50% cheaper), so they arrive
in the review queue within about an hour. Manual "now" writes stream immediately.

## Model, cost and quality

- Default model `claude-opus-5-5` with effort `high`, set in `.env` (`CLAUDE_MODEL`, `CLAUDE_EFFORT`).
  Effort is the main quality/cost dial; try `medium` on one site and compare.
- Each site's profile is a cached system prompt, so repeated articles for the same site
  re-read it at a fraction of the price.
- Output is enforced as JSON (title, slug, meta description, excerpt, tags, Markdown body).
- Live requests opt in to server-side refusal fallback (`fallbacks: "default"`): if Claude
  declines a request, the API retries it on a recommended model instead of failing.
  Batch requests can't use it, so a declined batch item is retried live.
- Every call is logged with tokens and cost (`generation_runs`), shown per site and month.

## Deploying on EC2

Assumes Ubuntu, a domain (e.g. `hub.example.com`) pointing at the instance, ports 80/443 open.

```bash
# once
sudo apt install -y nginx postgresql certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm install -g pm2
sudo -u postgres psql -c "create user contenthub with password '…';" -c "create database contenthub owner contenthub;"

git clone <this repo> /opt/content-hub && cd /opt/content-hub
cp .env.example .env    # fill in DATABASE_URL, ANTHROPIC_API_KEY, ADMIN_*, SESSION_SECRET, ANDROID_*
npm ci && npm run db:migrate && npm run build
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup

sudo cp deploy/nginx.conf /etc/nginx/sites-available/content-hub   # edit server_name
sudo ln -s /etc/nginx/sites-available/content-hub /etc/nginx/sites-enabled/
sudo certbot --nginx -d hub.example.com
```

Updating: `git pull && npm ci && npm run db:migrate && npm run build && pm2 reload all`.
The worker waits for running generations before restarting.

Instead of local Postgres you can use RDS: just point `DATABASE_URL` at it.

## Android app

The app (`android/`) is a **Trusted Web Activity**: it opens the hub's review screens full-screen,
using the phone's Chrome engine, with your login kept for 60 days. Because the screens come from the
hub, every improvement to the hub reaches the app immediately without a new app release. The review
page is laid out for phones: preview first, editor below, *Approve* pinned to the bottom.

**One-time setup**

1. The hub must be live on HTTPS (see EC2 above).
2. In `android/twa.properties` set `hostName` (your hub's domain) and `applicationId` (a unique
   package name such as `com.yourcompany.contenthub`; it can never change after the first upload).
   Set the same package name as `ANDROID_PACKAGE_NAME` in the hub's `.env`.
3. Create your upload key on your own machine: `bash scripts/android-keystore.sh`. It prints the
   four GitHub secrets to add (Settings → Secrets and variables → Actions).
4. GitHub → Actions → **Android app bundle** → *Run workflow*. Download the `.aab` from the run.
5. Google Play Console → create the app → **Test and release → Testing → Internal testing** → upload
   the `.aab`, add yourself as a tester, install from the opt-in link. (Internal testing needs no
   store review, and the app can stay private.) Use `android/play-store-icon-512.png` as the icon.
6. Play Console → **Test and release → App integrity → App signing**: copy the *App signing key
   certificate* SHA-256 fingerprint into `ANDROID_CERT_SHA256` in the hub's `.env`, restart the hub,
   and check `https://<hub>/.well-known/assetlinks.json`. Without this step the app still works but
   shows a small address bar at the top.

**New version:** only needed if `twa.properties` or the icon changes. Run the workflow again;
the version code increases automatically.

**Build locally instead** (needs JDK 17+ and the Android SDK):
`cd android && ./gradlew bundleRelease` (unsigned) or with `ANDROID_KEYSTORE_PATH`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` set for a signed bundle.

**Icons:** replace the placeholder by saving your logo as `scripts/icon-source.png` (square,
≥1024 px) and running `python3 scripts/make-icons.py` (needs Pillow).

## Security notes

- One admin login (`ADMIN_USER` / `ADMIN_PASSWORD`), stored as a signed 60-day cookie. Serve the
  hub only over HTTPS. Changing `SESSION_SECRET` signs out every device.
- Sites verify each article with an HMAC signature and a 5-minute timestamp window, using a
  per-site secret you can rotate in the site's settings.
- Keep `.env` and the Android keystore out of git (both are ignored).

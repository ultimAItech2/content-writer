/**
 * A stand-in for a site's CMS, for testing the hub end to end without touching a real site.
 * Verifies the signature exactly like site-integration/ does and prints what it receives.
 *
 *   HUB_SECRET=<secret from the hub> npm run mock-cms        # listens on :4000
 *   CMS endpoint in the hub:  http://localhost:4000/api/content-hub/articles
 */
import { createServer } from "node:http";
import { signPayload } from "../src/lib/publish";

const secret = process.env.HUB_SECRET ?? "";
const port = Number(process.env.PORT ?? 4000);

createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const ts = String(req.headers["x-hub-timestamp"] ?? "");
    const sig = String(req.headers["x-hub-signature"] ?? "");
    const ok = !secret || signPayload(secret, ts, body) === sig;
    if (!ok) {
      console.log(`✗ ${req.method} ${req.url} — invalid signature`);
      res.writeHead(401).end("Invalid signature");
      return;
    }
    const a = JSON.parse(body || "{}");
    console.log(`✓ received "${a.title}" (/${a.slug}) for site ${a.site}, ${a.bodyMarkdown?.length ?? 0} chars, publishedAt ${a.publishedAt}`);
    res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
  });
}).listen(port, () => console.log(`mock CMS listening on :${port}${secret ? "" : " (signature check off: HUB_SECRET not set)"}`));

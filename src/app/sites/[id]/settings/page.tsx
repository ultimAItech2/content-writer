import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { rotateSecretAction, updateSiteAction } from "@/app/actions";
import { SiteForm } from "@/components/SiteForm";
import { Flash, type Notice } from "@/components/ui";
import { db } from "@/db";
import { sites } from "@/db/schema";

export default async function SiteSettingsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Notice> }) {
  await connection();
  const { id } = await params;
  const site = await db.query.sites.findFirst({ where: eq(sites.id, id) });
  if (!site) notFound();

  return (
    <>
      <p className="crumbs">
        <Link href={`/sites/${site.id}`}>← {site.name}</Link>
      </p>
      <h1>Settings · {site.name}</h1>
      <Flash params={await searchParams} />
      <SiteForm site={site} action={updateSiteAction} submitLabel="Save settings" />

      <section className="card">
        <h2>Shared secret</h2>
        <p className="hint">
          Set this as <code>HUB_SECRET</code> in the site&apos;s environment. The site uses it to verify that articles really come from the hub.
        </p>
        <details>
          <summary>Show secret</summary>
          <code className="secret">{site.cmsSecret}</code>
        </details>
        <form action={rotateSecretAction}>
          <input type="hidden" name="id" value={site.id} />
          <button type="submit">Generate a new secret</button>
        </form>
      </section>
    </>
  );
}

import { createSiteAction } from "@/app/actions";
import { SiteForm } from "@/components/SiteForm";
import { Flash, type Notice } from "@/components/ui";

export default async function NewSitePage({ searchParams }: { searchParams: Promise<Notice> }) {
  return (
    <>
      <h1>Add a site</h1>
      <Flash params={await searchParams} />
      <SiteForm action={createSiteAction} submitLabel="Create site" />
    </>
  );
}

import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import type { AdminOpportunityPages, AdminOrganisations, Taxonomies } from "@chartermission/contracts";
import { Icon } from "@chartermission/ui";
import { OrganisationsConsole } from "@/components/opportunities/organisations-console";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonTable } from "@/components/skeletons";
import { LoadError, NoAccess } from "@/components/states";
import { ApiError } from "@/lib/api/errors";
import { apiGet, requireViewer } from "@/lib/api/server";
import { PERM, can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Organisations" };

async function Organisations() {
  const viewer = await requireViewer("/opportunities/organisations");
  if (!can(viewer, PERM.opportunityManage)) return <NoAccess section="opportunities" />;
  let data: [AdminOrganisations, AdminOpportunityPages, Taxonomies];
  try {
    data = await Promise.all([
      apiGet<AdminOrganisations>("/admin/opportunities/organisations"),
      apiGet<AdminOpportunityPages>("/admin/opportunities/pages"),
      apiGet<Taxonomies>("/taxonomies"),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) return <NoAccess section="opportunities" />;
    return <LoadError message={e instanceof ApiError ? e.message : "The organisations couldn’t be loaded."} />;
  }
  const [organisations, pages, taxonomies] = data;
  return <OrganisationsConsole initial={organisations.items} pages={pages.items} countries={taxonomies.countries} />;
}

/** The organisation pages the team runs to post opportunities as: add, edit, merge and delete. */
export default function OpportunityOrganisationsPage() {
  return (
    <>
      <Link href="/opportunities" className="flex w-fit items-center gap-1 rounded-sm text-sm font-medium text-primary hover:underline">
        <Icon name="chevron-left" size={16} className="rtl:rotate-180" />
        All opportunities
      </Link>
      <PageHeader
        title="Organisations"
        description="The organisation pages the team runs, to post opportunities as. Edit their details and logo, merge two pages for the same organisation, or delete one that isn’t needed."
      />
      <Suspense fallback={<SkeletonTable label="Loading organisations" rows={6} />}>
        <Organisations />
      </Suspense>
    </>
  );
}

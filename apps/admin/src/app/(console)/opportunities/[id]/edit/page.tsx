import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import type { AdminOpportunityEdit, AdminOpportunityPages, Taxonomies } from "@chartermission/contracts";
import { Icon } from "@chartermission/ui";
import { OpportunityEditForm } from "@/components/opportunities/opportunity-edit-form";
import { SkeletonCard } from "@/components/skeletons";
import { EmptyState, LoadError, NoAccess } from "@/components/states";
import { ApiError } from "@/lib/api/errors";
import { apiGet, apiGetOrNull, requireViewer } from "@/lib/api/server";
import { PERM, can } from "@/lib/permissions";

export const metadata: Metadata = { title: "Edit opportunity" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Missing() {
  return (
    <div className="rounded-card border border-line bg-card">
      <EmptyState icon="briefcase" title="Opportunity not found">
        <Link href="/opportunities" className="text-primary hover:underline">
          Back to all opportunities
        </Link>
      </EmptyState>
    </div>
  );
}

async function Edit({ params }: Pick<PageProps<"/opportunities/[id]/edit">, "params">) {
  const { id } = await params;
  const viewer = await requireViewer(`/opportunities/${id}/edit`);
  if (!can(viewer, PERM.opportunityManage)) return <NoAccess section="opportunities" />;
  if (!UUID.test(id)) return <Missing />;
  let listing: AdminOpportunityEdit | null;
  let pages: AdminOpportunityPages;
  let taxonomies: Taxonomies;
  try {
    [listing, pages, taxonomies] = await Promise.all([
      apiGetOrNull<AdminOpportunityEdit>(`/admin/opportunities/${id}/edit`),
      apiGet<AdminOpportunityPages>("/admin/opportunities/pages"),
      apiGet<Taxonomies>("/taxonomies"),
    ]);
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) return <NoAccess section="opportunities" />;
    return <LoadError message={e instanceof ApiError ? e.message : "The opportunity couldn’t be loaded."} />;
  }
  if (!listing) return <Missing />;
  return <OpportunityEditForm key={listing.id} listing={listing} pages={pages.items} sectors={taxonomies.sectors} countries={taxonomies.countries} />;
}

/** Edit any opportunity: its details, where to apply and, for imported ones, the page it is posted as. */
export default function EditOpportunityPage(props: PageProps<"/opportunities/[id]/edit">) {
  return (
    <>
      <Link href="/opportunities" className="flex w-fit items-center gap-1 rounded-sm text-sm font-medium text-primary hover:underline">
        <Icon name="chevron-left" size={16} className="rtl:rotate-180" />
        All opportunities
      </Link>
      <Suspense fallback={<SkeletonCard lines={8} />}>
        <Edit params={props.params} />
      </Suspense>
    </>
  );
}

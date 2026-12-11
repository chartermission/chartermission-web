import { Suspense } from "react";
import type { Metadata } from "next";
import { StatusAwardKind, type AdminStatusRow } from "@chartermission/contracts";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { StatusesConsole, type StatusFilters } from "@/components/competition/statuses-console";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonTable } from "@/components/skeletons";
import { LoadError, NoAccess } from "@/components/states";
import { competitionViewer, firstParam, loadCompetition } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Statuses" };

async function Statuses({ searchParams }: Pick<PageProps<"/competition/statuses">, "searchParams">) {
  const params = await searchParams;
  const kind = StatusAwardKind.safeParse(firstParam(params.kind));
  const active = firstParam(params.active);
  const filters: StatusFilters = {
    kind: kind.success ? kind.data : undefined,
    active: active === "false" ? "ended" : active === "all" ? "all" : "active",
  };
  if (!(await competitionViewer("/competition/statuses"))) return <NoAccess section="the competition" />;
  const result = await loadCompetition<AdminStatusRow[]>(
    "/admin/competition/statuses",
    { kind: filters.kind, active: filters.active === "all" ? undefined : filters.active === "active" },
    "The statuses couldn’t be loaded.",
  );
  if (!result.ok) return <LoadError message={result.message} />;
  return <StatusesConsole key={JSON.stringify(filters)} filters={filters} initial={result.data} />;
}

/** Statuses members hold: Top Voice, Podium, tier badges, the gold frame and ring… Grant or revoke them by hand. */
export default function StatusesPage(props: PageProps<"/competition/statuses">) {
  return (
    <>
      <PageHeader title="Statuses" description="Honours awarded with the monthly results, and any granted by hand. Revoking one takes it off the member’s profile at once." />
      <CompetitionTabs active="/competition/statuses" />
      <Suspense fallback={<SkeletonTable label="Loading statuses" rows={8} />}>
        <Statuses searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

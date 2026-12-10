import { Suspense } from "react";
import type { Metadata } from "next";
import type { AdminPointsAppealRow } from "@chartermission/contracts";
import { AppealsQueue, type AppealFilter } from "@/components/competition/appeals-queue";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonTable } from "@/components/skeletons";
import { LoadError, NoAccess } from "@/components/states";
import { competitionViewer, firstParam, loadCompetition } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Points appeals" };

const FILTERS: AppealFilter[] = ["pending", "upheld", "overturned", "all"];

async function Appeals({ searchParams }: Pick<PageProps<"/competition/appeals">, "searchParams">) {
  const raw = firstParam((await searchParams).status) as AppealFilter | undefined;
  const status: AppealFilter = raw && FILTERS.includes(raw) ? raw : "pending";
  if (!(await competitionViewer("/competition/appeals"))) return <NoAccess section="the competition" />;
  const result = await loadCompetition<AdminPointsAppealRow[]>(
    "/admin/competition/appeals",
    { status: status === "all" ? undefined : status },
    "The appeals couldn’t be loaded.",
  );
  if (!result.ok) return <LoadError message={result.message} />;
  return <AppealsQueue key={status} filter={status} initial={result.data} />;
}

/** Members asking for reversed points back: uphold the reversal or restore the points. */
export default function CompetitionAppealsPage(props: PageProps<"/competition/appeals">) {
  return (
    <>
      <PageHeader title="Points appeals" description="A member can appeal a reversal of their points once. Uphold the reversal or restore the points; the member sees your note." />
      <CompetitionTabs active="/competition/appeals" />
      <Suspense fallback={<SkeletonTable label="Loading appeals" rows={5} />}>
        <Appeals searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

import { Suspense } from "react";
import type { Metadata } from "next";
import type { AdminPeriodRow } from "@chartermission/contracts";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { PeriodsList } from "@/components/competition/periods-list";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonTable } from "@/components/skeletons";
import { LoadError, NoAccess } from "@/components/states";
import { competitionViewer, firstParam, loadCompetition } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Monthly review" };

async function Periods({ searchParams }: Pick<PageProps<"/competition/review">, "searchParams">) {
  const kind = firstParam((await searchParams).kind) === "week" ? "week" : "month";
  if (!(await competitionViewer("/competition/review"))) return <NoAccess section="the competition" />;
  const result = await loadCompetition<AdminPeriodRow[]>("/admin/competition/periods", { kind }, "The periods couldn’t be loaded.");
  if (!result.ok) return <LoadError message={result.message} />;
  return <PeriodsList key={kind} kind={kind} periods={result.data} />;
}

/** Weeks and months: when they lock, the review window, open fair-play flags and publishing. */
export default function ReviewPage(props: PageProps<"/competition/review">) {
  return (
    <>
      <PageHeader
        title="Monthly review"
        description="On the 1st the month locks and tiers are recorded. Check the top ranks and fair-play flags, then publish the winners."
      />
      <CompetitionTabs active="/competition/review" />
      <Suspense fallback={<SkeletonTable label="Loading periods" rows={6} />}>
        <Periods searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

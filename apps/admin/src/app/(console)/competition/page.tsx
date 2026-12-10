import { Suspense } from "react";
import type { Metadata } from "next";
import type { CompetitionOverview } from "@chartermission/contracts";
import { CompetitionOverviewView } from "@/components/competition/overview";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonCard } from "@/components/skeletons";
import { LoadError, NoAccess } from "@/components/states";
import { competitionViewer, loadCompetition } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Competition" };

async function Overview() {
  if (!(await competitionViewer("/competition"))) return <NoAccess section="the competition" />;
  const result = await loadCompetition<CompetitionOverview>("/admin/competition/overview", undefined, "The competition overview couldn’t be loaded.");
  if (!result.ok) return <LoadError message={result.message} />;
  return <CompetitionOverviewView data={result.data} />;
}

/** Competition overview: this week and month in numbers, the work waiting for the team and the Top 10 now. */
export default function CompetitionPage() {
  return (
    <>
      <PageHeader title="Competition" description="Points, leaderboards and monthly statuses for the Founding Season. Every change is recorded in the audit log." />
      <CompetitionTabs active="/competition" />
      <Suspense fallback={<SkeletonCard lines={8} />}>
        <Overview />
      </Suspense>
    </>
  );
}

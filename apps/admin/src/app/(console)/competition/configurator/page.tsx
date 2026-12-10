import { Suspense } from "react";
import type { Metadata } from "next";
import type { CompetitionSettings } from "@chartermission/contracts";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { CompetitionConfigurator } from "@/components/competition/configurator";
import { PageHeader } from "@/components/shell/page-header";
import { LoadError, NoAccess } from "@/components/states";
import { competitionViewer, loadCompetition } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Competition configurator" };

async function Configurator() {
  if (!(await competitionViewer("/competition/configurator"))) return <NoAccess section="the competition" />;
  const result = await loadCompetition<CompetitionSettings>("/admin/competition/settings", undefined, "The competition settings couldn’t be loaded.");
  if (!result.ok) return <LoadError message={result.message} />;
  return <CompetitionConfigurator initial={result.data} />;
}

/** Every number of the competition (CompetitionSettings), in sections, saved together. */
export default function CompetitionConfiguratorPage() {
  return (
    <>
      <PageHeader title="Competition configurator" description="Points for each action, caps, quality rules, streaks, levels, tiers, honours and the monthly schedule." />
      <CompetitionTabs active="/competition/configurator" />
      <Suspense fallback={<div className="h-96 animate-pulse rounded-card border border-line bg-card" />}>
        <Configurator />
      </Suspense>
    </>
  );
}

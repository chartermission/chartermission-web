import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { CompetitionRulesView, MonthlyResults } from "@chartermission/contracts";
import { Icon, buttonClasses } from "@chartermission/ui";
import { tierNamesOf } from "@/components/competition/format";
import { MonthlyResultsView } from "@/components/competition/monthly-results";
import { RulesView } from "@/components/competition/rules-view";
import { PageHeader, PageShell } from "@/components/discover/page-shell";
import { settle } from "@/components/social/data";
import { errorMessage } from "@/components/social/error-message";
import { EmptyState, LoadingStatus, PanelSkeleton, SectionError } from "@/components/social/skeletons";
import { apiGet, apiGetOrNull, requireViewer } from "@/lib/api/server";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("How the competition works"), description: t("Points, boards, levels, streaks, monthly tiers and fair play on Charter Mission.") };
}

async function Rules() {
  await requireViewer("/competition");
  const [rules, results] = await Promise.all([
    settle(apiGet<CompetitionRulesView>("/competition/rules")),
    settle(apiGetOrNull<MonthlyResults>("/competition/results")),
  ]);
  if (!rules.ok) return <SectionError message={errorMessage(rules.error)} retryHref="/competition" />;
  if (!rules.data.enabled)
    return (
      <EmptyState icon="trending" title="The leaderboards are paused">
        Points and rankings are switched off for now. Everything you earned is kept in your points history.
      </EmptyState>
    );
  return (
    <>
      <RulesView rules={rules.data} />
      <section aria-labelledby="latest-results" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="latest-results" className="text-h2 text-ink">
            Latest monthly results
          </h2>
          <Link href="/competition/results" className="text-sm font-medium text-primary-light hover:underline">
            All results
          </Link>
        </div>
        {results.ok && results.data ? (
          <MonthlyResultsView results={results.data} tierNames={tierNamesOf(rules.data)} />
        ) : results.ok ? (
          <EmptyState icon="calendar" title="No results published yet">
            Winners are published in the first days of each month, once the team has reviewed the top of the board.
          </EmptyState>
        ) : (
          <SectionError message={errorMessage(results.error)} retryHref="/competition" />
        )}
      </section>
    </>
  );
}

/** "How it works": the rules members compete by, from the admin configurator, and the latest winners. */
export default function CompetitionPage() {
  return (
    <PageShell className="max-w-[860px] max-sm:px-3 max-sm:pt-4">
      <PageHeader
        title="How it works"
        description="How you earn points, climb the boards and win monthly statuses."
        actions={
          <Link href="/leaderboard" className={buttonClasses({ className: "max-sm:px-3" })}>
            <Icon name="trending" size={18} />
            <span className="max-sm:sr-only">Leaderboard</span>
          </Link>
        }
      />
      <Suspense
        fallback={
          <>
            <LoadingStatus label="Loading the rules" />
            <PanelSkeleton className="h-[120px]" lines={1} />
            <PanelSkeleton className="h-[420px]" lines={8} />
          </>
        }
      >
        <Rules />
      </Suspense>
    </PageShell>
  );
}

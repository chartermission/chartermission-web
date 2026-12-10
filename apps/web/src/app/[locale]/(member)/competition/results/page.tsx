import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { CompetitionRulesView, MonthlyResults } from "@chartermission/contracts";
import { Icon, buttonClasses } from "@chartermission/ui";
import { periodLabel, shiftMonth, tierNamesOf } from "@/components/competition/format";
import { MonthlyResultsView } from "@/components/competition/monthly-results";
import { PageHeader, PageShell } from "@/components/discover/page-shell";
import { settle } from "@/components/social/data";
import { errorMessage } from "@/components/social/error-message";
import { EmptyState, LoadingStatus, PanelSkeleton, SectionError } from "@/components/social/skeletons";
import { apiGet, apiGetOrNull, requireViewer } from "@/lib/api/server";
import { getIntlTag, getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Monthly results") };
}

type Props = PageProps<"/[locale]/competition/results">;

async function Results({ searchParams }: Props) {
  await requireViewer("/competition/results");
  const t = await getT();
  const intl = await getIntlTag();
  const raw = (await searchParams).month;
  const asked = typeof raw === "string" && /^\d{4}-\d{2}$/.test(raw) ? raw : undefined;
  const [results, rules] = await Promise.all([
    settle(apiGetOrNull<MonthlyResults>("/competition/results", { periodKey: asked })),
    apiGet<CompetitionRulesView>("/competition/rules").catch(() => null),
  ]);
  if (!results.ok) return <SectionError message={errorMessage(results.error)} retryHref="/competition/results" />;
  const month = results.data?.periodKey ?? asked ?? null;
  const thisMonth = new Date().toISOString().slice(0, 7);
  const label = (key: string) => periodLabel(intl, key, (week, year) => t("Week {week}, {year}", { week, year }));

  return (
    <>
      {month && (
        <nav aria-label={t("Months")} className="flex items-center justify-between gap-3">
          <Link href={`/competition/results?month=${shiftMonth(month, -1)}`} className={buttonClasses({ variant: "secondary", size: "small" })}>
            <Icon name="chevron-left" size={16} className="rtl:rotate-180" />
            {label(shiftMonth(month, -1))}
          </Link>
          <span className="text-h3 text-ink">{label(month)}</span>
          {shiftMonth(month, 1) < thisMonth ? (
            <Link href={`/competition/results?month=${shiftMonth(month, 1)}`} className={buttonClasses({ variant: "secondary", size: "small" })}>
              {label(shiftMonth(month, 1))}
              <Icon name="chevron-right" size={16} className="rtl:rotate-180" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
      {results.data ? (
        <MonthlyResultsView results={results.data} tierNames={tierNamesOf(rules)} />
      ) : (
        <EmptyState icon="calendar" title={asked ? "No results for this month" : "No results published yet"}>
          Winners are published in the first days of each month, once the team has reviewed the top of the board.
        </EmptyState>
      )}
    </>
  );
}

/** Published monthly results, month by month. */
export default function ResultsPage(props: Props) {
  return (
    <PageShell className="max-w-[860px] max-sm:px-3 max-sm:pt-4">
      <PageHeader
        title="Monthly results"
        description="Member of the Month, Top Voice, the Top 10 and the Chapter Cup."
        actions={
          <Link href="/competition" className={buttonClasses({ variant: "secondary", className: "max-sm:px-3" })}>
            <Icon name="info" size={18} />
            <span className="max-sm:sr-only">How it works</span>
          </Link>
        }
      />
      <Suspense
        fallback={
          <>
            <LoadingStatus label="Loading results" />
            <PanelSkeleton className="h-[420px]" lines={8} />
          </>
        }
      >
        <Results {...props} />
      </Suspense>
    </PageShell>
  );
}

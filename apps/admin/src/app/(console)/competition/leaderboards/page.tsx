import { Suspense } from "react";
import type { Metadata } from "next";
import {
  LeaderboardBoard,
  LeaderboardPeriod,
  LeaderboardScope,
  type AdminPeriodRow,
  type Leaderboard,
  type Taxonomies,
} from "@chartermission/contracts";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { LeaderboardBrowser, type LeaderboardFilters } from "@/components/competition/leaderboard-browser";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonTable } from "@/components/skeletons";
import { NoAccess } from "@/components/states";
import { apiGet } from "@/lib/api/server";
import { competitionViewer, firstParam, loadCompetition } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Leaderboards" };

const LEADERBOARD_PAGE_SIZE = 50;

function parseFilters(params: Record<string, string | string[] | undefined>): LeaderboardFilters {
  const board = LeaderboardBoard.safeParse(firstParam(params.board));
  const period = LeaderboardPeriod.safeParse(firstParam(params.period));
  const scope = LeaderboardScope.safeParse(firstParam(params.scope));
  const periodKey = firstParam(params.periodKey);
  return {
    board: board.success ? board.data : "overall",
    period: period.success ? period.data : "month",
    scope: scope.success ? scope.data : "africa",
    scopeId: firstParam(params.scopeId)?.slice(0, 64),
    periodKey: periodKey && /^\d{4}-(W\d{2}|\d{2})$/.test(periodKey) ? periodKey : undefined,
  };
}

async function Leaderboards({ searchParams }: Pick<PageProps<"/competition/leaderboards">, "searchParams">) {
  const filters = parseFilters(await searchParams);
  if (!(await competitionViewer("/competition/leaderboards"))) return <NoAccess section="the competition" />;
  const needsScope = filters.scope !== "africa" && !filters.scopeId;
  const [board, taxonomies, periods] = await Promise.all([
    needsScope
      ? null
      : loadCompetition<Leaderboard>(
          "/admin/competition/leaderboard",
          {
            board: filters.board,
            period: filters.period,
            scope: filters.scope,
            scopeId: filters.scope === "africa" ? undefined : filters.scopeId,
            periodKey: filters.period === "all" ? undefined : filters.periodKey,
            limit: LEADERBOARD_PAGE_SIZE,
            offset: 0,
          },
          "The leaderboard couldn’t be loaded.",
        ),
    apiGet<Taxonomies>("/taxonomies").catch(() => null),
    filters.period === "all" ? [] : apiGet<AdminPeriodRow[]>("/admin/competition/periods", { kind: filters.period }).catch(() => [] as AdminPeriodRow[]),
  ]);
  return (
    <LeaderboardBrowser
      key={JSON.stringify(filters)}
      filters={filters}
      result={board}
      countries={taxonomies?.countries ?? []}
      periods={periods}
      pageSize={LEADERBOARD_PAGE_SIZE}
    />
  );
}

/** Any board, period and scope, live or a past week or month. */
export default function LeaderboardsPage(props: PageProps<"/competition/leaderboards">) {
  return (
    <>
      <PageHeader title="Leaderboards" description="The four boards for this week, this month or all time, across Africa, one chapter or one country. Past weeks and months show their locked results." />
      <CompetitionTabs active="/competition/leaderboards" />
      <Suspense fallback={<SkeletonTable label="Loading the leaderboard" rows={10} />}>
        <Leaderboards searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

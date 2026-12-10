import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import type { CompetitionMe, CompetitionRulesView, Leaderboard } from "@chartermission/contracts";
import { Icon, buttonClasses } from "@chartermission/ui";
import { BoardTabs, PeriodScopeSwitches } from "@/components/competition/leaderboard-controls";
import { LeaderboardList } from "@/components/competition/leaderboard-list";
import { MeCard } from "@/components/competition/me-card";
import { BOARD_LABELS, isBoard, isPeriod, isScope, tierNamesOf, type LeaderboardParams } from "@/components/competition/format";
import { PageHeader, PageShell } from "@/components/discover/page-shell";
import { settle } from "@/components/social/data";
import { errorMessage } from "@/components/social/error-message";
import { absoluteDateTime } from "@/components/social/format";
import { EmptyState, LoadingStatus, PanelSkeleton, SectionError } from "@/components/social/skeletons";
import { isApiError } from "@/lib/api/errors";
import { apiGet, requireViewer } from "@/lib/api/server";
import { getIntlTag, getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Leaderboard"), description: t("Earn points by taking part, climb the boards and win monthly statuses.") };
}

type Props = PageProps<"/[locale]/leaderboard">;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function parseParams(query: Record<string, string | string[] | undefined>): LeaderboardParams {
  const board = first(query.board);
  const period = first(query.period);
  const scope = first(query.scope);
  return { board: isBoard(board) ? board : "overall", period: isPeriod(period) ? period : "month", scope: isScope(scope) ? scope : "africa" };
}

async function Board({ searchParams }: Props) {
  await requireViewer("/leaderboard");
  const t = await getT();
  const intl = await getIntlTag();
  const current = parseParams(await searchParams);
  const [me, board, rules] = await Promise.all([
    settle(apiGet<CompetitionMe>("/competition/me")),
    settle(apiGet<Leaderboard>("/competition/leaderboard", { board: current.board, period: current.period, scope: current.scope, limit: 50 })),
    apiGet<CompetitionRulesView>("/competition/rules").catch(() => null),
  ]);

  if ((me.ok && !me.data.enabled) || (rules && !rules.enabled)) {
    return (
      <EmptyState icon="trending" title="The leaderboards are paused">
        Points and rankings are switched off for now. Everything you earned is kept in your points history.
      </EmptyState>
    );
  }

  const tierNames = tierNamesOf(rules);
  const noHomeChapter = current.scope === "chapter" && me.ok && !me.data.homeChapter;

  let list: ReactNode;
  if (noHomeChapter) {
    list = (
      <EmptyState
        icon="globe"
        title="Choose your home chapter"
        actions={
          <Link href="/settings#home-chapter" className={buttonClasses({ size: "small" })}>
            Choose home chapter
          </Link>
        }
      >
        Your home chapter decides which chapter board you’re on and which chapter your points count for in the Chapter Cup.
      </EmptyState>
    );
  } else if (!board.ok) {
    list =
      isApiError(board.error) && (board.error.status === 404 || board.error.status === 422) ? (
        <EmptyState icon="map-pin" title="Nothing to show for this choice">
          {board.error.message}
        </EmptyState>
      ) : (
        <SectionError message={errorMessage(board.error)} retryHref="/leaderboard" />
      );
  } else if (!board.data.rows.length) {
    list = (
      <EmptyState icon="trending" title="Nobody ranks here yet">
        Be the first: post, comment, join an event or invite a colleague to start earning points.
      </EmptyState>
    );
  } else {
    list = <LeaderboardList initial={board.data} query={{ board: current.board, period: current.period, scope: current.scope }} tierNames={tierNames} />;
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {me.ok ? <MeCard me={me.data} scope={current.scope} tierNames={tierNames} /> : <SectionError message={errorMessage(me.error)} retryHref="/leaderboard" />}
      <section aria-labelledby="board-heading" className="flex flex-col gap-4">
        <h2 id="board-heading" className="sr-only">
          {t("{board} board", { board: t(BOARD_LABELS[current.board]) })}
        </h2>
        <BoardTabs current={current} />
        <PeriodScopeSwitches current={current} />
        {board.ok && !noHomeChapter && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-secondary">
            <span className="font-medium text-ink">{board.data.scopeName}</span>
            <span aria-hidden="true">·</span>
            <span>{t("{count} members ranked", { count: board.data.total })}</span>
            <span aria-hidden="true">·</span>
            {board.data.final ? (
              <span className="flex items-center gap-1">
                <Icon name="check" size={12} />
                Final results
              </span>
            ) : (
              <span>{t("Updated {time}", { time: absoluteDateTime(intl, board.data.updatedAt) })}</span>
            )}
          </p>
        )}
        {list}
      </section>
      <p className="flex items-start gap-2 text-xs text-secondary">
        <Icon name="shield" size={14} className="mt-0.5 shrink-0" />
        Charter Mission team accounts never rank. Points that break the fair-play rules are reversed, and you can appeal a reversal once.
      </p>
    </div>
  );
}

/** Leaderboards: four boards × this week / this month / all time × Africa, chapter, country. */
export default function LeaderboardPage(props: Props) {
  return (
    <PageShell className="max-w-[1008px] max-sm:px-3 max-sm:pt-4">
      <PageHeader
        title="Leaderboard"
        description="Earn points by taking part, climb the boards and win monthly statuses."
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
            <LoadingStatus label="Loading the leaderboard" />
            <PanelSkeleton className="h-[260px]" lines={4} />
            <PanelSkeleton className="h-[480px]" lines={8} />
          </>
        }
      >
        <Board {...props} />
      </Suspense>
    </PageShell>
  );
}

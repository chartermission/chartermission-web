import Link from "next/link";
import { Suspense } from "react";
import type { CompetitionMe, WeeklyTop } from "@chartermission/contracts";
import { Icon, Panel } from "@chartermission/ui";
import { MemberAvatar } from "@/components/social/post-parts";
import { PanelSkeleton } from "@/components/social/skeletons";
import { apiGet, getViewer } from "@/lib/api/server";
import { NoTranslate } from "@/i18n/auto";
import { getIntlTag, getT } from "@/i18n/server";
import { GapLine, LevelBar } from "./parts";
import { headlineRank } from "./format";

/** "Your rank": this month's overall rank, gap to the Top 10, level and streak (GET /competition/me). */
function YourRank({ me, intl, t }: { me: CompetitionMe; intl: string; t: Awaited<ReturnType<typeof getT>> }) {
  const rank = headlineRank(me);
  return (
    <Panel aria-labelledby="rail-rank-heading" className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <h2 id="rail-rank-heading" className="text-h3 text-ink">
          Your rank
        </h2>
        <Link href="/leaderboard" className="text-xs text-primary-light hover:underline">
          Leaderboard
        </Link>
      </div>
      <Link href="/leaderboard" className="group flex items-center gap-3 rounded-lg bg-surface p-3 hover:bg-primary-tint-2">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-md font-semibold text-inverse tabular-nums">
          {rank?.rank ? `#${rank.rank.toLocaleString(intl)}` : "—"}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium text-ink group-hover:underline">{rank?.rank ? t("This month, all of Africa") : t("Not ranked yet")}</span>
          {rank ? <GapLine rank={rank} className="text-xs" /> : null}
          {!rank?.rank && me.eligibility.some((item) => !item.done) && <span className="text-xs text-secondary">{t("See what’s missing")}</span>}
        </span>
      </Link>
      <LevelBar level={me.level} total={me.totalPoints} compact />
      <p className="flex items-center justify-between text-xs text-secondary">
        <span className="flex items-center gap-1">
          <Icon name="flame" size={14} className="text-accent-orange" />
          {t("{count}-day streak", { count: me.streak.current })}
        </span>
        <span>{t("Today: {points} / {cap}", { points: me.today.cappedPoints, cap: me.today.dailyCap })}</span>
      </p>
    </Panel>
  );
}

function LastWeekTop({ top, intl, t }: { top: WeeklyTop; intl: string; t: Awaited<ReturnType<typeof getT>> }) {
  if (!top.rows.length) return null;
  return (
    <Panel aria-labelledby="rail-weekly-heading" className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between">
        <h2 id="rail-weekly-heading" className="text-h3 text-ink">
          {t("Last week’s Top {count}", { count: top.rows.length })}
        </h2>
        <Link href="/leaderboard?period=week" className="text-xs text-primary-light hover:underline">
          See all
        </Link>
      </div>
      <ol className="flex flex-col gap-2.5">
        {top.rows.map((row) => (
          <li key={row.member.id} className="flex items-center gap-2.5">
            <span className="w-5 shrink-0 text-center text-sm font-semibold text-secondary tabular-nums">{row.rank}</span>
            <MemberAvatar member={row.member} size={32} link />
            <span className="flex min-w-0 flex-1 flex-col">
              <Link href={`/${row.member.handle}`} className="truncate text-sm font-medium text-ink hover:underline">
                <NoTranslate>{row.member.name}</NoTranslate>
              </Link>
              {row.chapter && <span className="truncate text-xs text-secondary">{row.chapter.name}</span>}
            </span>
            <span className="shrink-0 text-xs font-medium text-primary tabular-nums">{row.points.toLocaleString(intl)}</span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

async function Widgets() {
  const viewer = await getViewer();
  if (!viewer) return null;
  const [me, top, t, intl] = await Promise.all([
    apiGet<CompetitionMe>("/competition/me").catch(() => null),
    apiGet<WeeklyTop>("/competition/weekly-top").catch(() => null),
    getT(),
    getIntlTag(),
  ]);
  // Competition switched off (or not reachable): the home page simply goes without.
  if (!me?.enabled) return null;
  return (
    <>
      <YourRank me={me} intl={intl} t={t} />
      {top && <LastWeekTop top={top} intl={intl} t={t} />}
    </>
  );
}

/** Home page competition cards: "Your rank" and "Last week's Top 10". Hidden when competition is off. */
export function CompetitionWidgets() {
  return (
    <Suspense fallback={<PanelSkeleton className="h-[200px]" lines={3} />}>
      <Widgets />
    </Suspense>
  );
}

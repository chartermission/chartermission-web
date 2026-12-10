"use client";

import Link from "next/link";
import type { CompetitionMe, LeaderboardScope, TierKey } from "@chartermission/contracts";
import { Icon, Panel, cn } from "@chartermission/ui";
import { useIntlTag, useT } from "@/i18n/client";
import { EligibilityChecklist, GapLine, LevelBar, TierChip } from "./parts";
import { headlineRank } from "./format";

function Stat({ label, value, note, icon }: { label: string; value: string; note?: string | null; icon: "trending" | "flame" | "clock" | "target" }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-lg bg-surface px-3 py-2.5">
      <span className="flex items-center gap-1.5 text-xs font-medium text-secondary">
        <Icon name={icon} size={14} />
        {label}
      </span>
      <span className="text-h3 text-ink tabular-nums">{value}</span>
      {note && <span className="text-xs text-secondary">{note}</span>}
    </div>
  );
}

/**
 * The member's own standing above the leaderboard: rank this month in the chosen scope, the gap to
 * the Top 10, tier, level progress, streak and today's capped points. Unranked members get the
 * checklist of what keeps them off the boards.
 */
export function MeCard({ me, scope, tierNames }: { me: CompetitionMe; scope: LeaderboardScope; tierNames?: Partial<Record<TierKey, string>> }) {
  const t = useT();
  const intl = useIntlTag();
  const rank = headlineRank(me, scope);
  const week = me.ranks.find((r) => r.board === "overall" && r.period === "week" && r.scope === "africa");
  const capPercent = Math.min(100, Math.round((me.today.cappedPoints / Math.max(1, me.today.dailyCap)) * 100));
  const next = me.streak.nextMilestone;

  return (
    <Panel aria-labelledby="me-card-heading" className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="me-card-heading" className="text-h3 text-ink">
            Your standing
          </h2>
          {rank && <GapLine rank={rank} />}
        </div>
        {rank?.tier && <TierChip tier={rank.tier} name={tierNames?.[rank.tier]} />}
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Stat
          icon="trending"
          label={t("Rank this month")}
          value={rank?.rank ? `#${rank.rank.toLocaleString(intl)}` : "—"}
          note={rank ? t("{count} points", { count: rank.points }) : null}
        />
        <Stat icon="target" label={t("This week")} value={week?.rank ? `#${week.rank.toLocaleString(intl)}` : "—"} note={week ? t("{count} points", { count: week.points }) : null} />
        <Stat
          icon="flame"
          label={t("Streak")}
          value={t("{count} days", { count: me.streak.current })}
          note={next ? t("Bonus at {days} days: +{points}", { days: next.days, points: next.points }) : t("Longest: {count} days", { count: me.streak.longest })}
        />
        <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-surface px-3 py-2.5">
          <span className="flex items-center gap-1.5 text-xs font-medium text-secondary">
            <Icon name="clock" size={14} />
            {t("Today")}
          </span>
          <span className="text-h3 text-ink tabular-nums">
            {me.today.cappedPoints.toLocaleString(intl)}
            <span className="text-sm font-normal text-secondary"> / {me.today.dailyCap.toLocaleString(intl)}</span>
          </span>
          <div
            role="progressbar"
            aria-label={t("Points today against the daily cap")}
            aria-valuemin={0}
            aria-valuemax={me.today.dailyCap}
            aria-valuenow={me.today.cappedPoints}
            className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <span className={cn("block h-full rounded-full", capPercent >= 100 ? "bg-warning" : "bg-accent")} style={{ width: `${capPercent}%` }} />
          </div>
          {capPercent >= 100 && <span className="text-xs text-secondary">Daily cap reached</span>}
        </div>
      </div>

      <LevelBar level={me.level} total={me.totalPoints} />

      <EligibilityChecklist items={me.eligibility.filter((item) => !item.done).length ? me.eligibility : []} />

      <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-3 text-sm">
        <Link href="/points" className="flex items-center gap-1.5 font-medium text-primary-light hover:underline">
          <Icon name="clipboard" size={16} />
          Points history
        </Link>
        <Link href="/competition" className="flex items-center gap-1.5 font-medium text-primary-light hover:underline">
          <Icon name="info" size={16} />
          How it works
        </Link>
        <Link href="/competition/results" className="flex items-center gap-1.5 font-medium text-primary-light hover:underline">
          <Icon name="megaphone" size={16} />
          Monthly results
        </Link>
      </div>
    </Panel>
  );
}

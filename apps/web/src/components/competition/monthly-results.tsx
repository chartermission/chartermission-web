"use client";

import Link from "next/link";
import type { MonthlyResults, TierKey } from "@chartermission/contracts";
import { Icon, Panel, VerifiedBadge } from "@chartermission/ui";
import { MemberAvatar } from "@/components/social/post-parts";
import { NoTranslate } from "@/i18n/auto";
import { useIntlTag, useT } from "@/i18n/client";
import { absoluteDate } from "@/components/social/format";
import { periodLabel } from "./format";
import { LeaderboardRowView } from "./parts";

/** Published results of one month: Top Voice, the overall Top 10 and the Chapter Cup. */
export function MonthlyResultsView({ results, tierNames }: { results: MonthlyResults; tierNames?: Partial<Record<TierKey, string>> }) {
  const t = useT();
  const intl = useIntlTag();
  const month = periodLabel(intl, results.periodKey, (week, year) => t("Week {week}, {year}", { week, year }));
  const winner = results.overall.find((row) => row.rank === 1) ?? null;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-secondary">{t("{month} · published {date}", { month, date: absoluteDate(intl, results.publishedAt) })}</p>

      <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
        {winner && (
          <Panel className="flex items-center gap-4 border-[#d9a521]/50 bg-[#fffaeb] p-5">
            <MemberAvatar member={winner.member} size={56} link />
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="text-label font-semibold tracking-wide text-[#7a5a06] uppercase">Member of the Month</p>
              <Link href={`/${winner.member.handle}`} className="flex items-center gap-1 truncate text-md font-semibold text-ink hover:underline">
                <NoTranslate>{winner.member.name}</NoTranslate>
                {winner.member.verified && <VerifiedBadge size={16} className="shrink-0" label="Verified" />}
              </Link>
              <p className="text-xs text-secondary">{t("{count} points", { count: winner.points })}</p>
            </div>
          </Panel>
        )}
        {results.topVoice && (
          <Panel className="flex items-center gap-4 p-5">
            <MemberAvatar member={results.topVoice} size={56} link />
            <div className="flex min-w-0 flex-col gap-0.5">
              <p className="flex items-center gap-1 text-label font-semibold tracking-wide text-primary uppercase">
                <Icon name="megaphone" size={14} />
                Top Voice
              </p>
              <Link href={`/${results.topVoice.handle}`} className="truncate text-md font-semibold text-ink hover:underline">
                <NoTranslate>{results.topVoice.name}</NoTranslate>
              </Link>
              <p className="text-xs text-secondary">First on the Contributors board</p>
            </div>
          </Panel>
        )}
      </div>

      <section aria-labelledby="results-top10" className="flex flex-col gap-2">
        <h3 id="results-top10" className="text-md font-semibold text-ink">
          Top 10 overall
        </h3>
        {results.overall.length ? (
          <Panel className="overflow-hidden p-0">
            <ol className="flex flex-col divide-y divide-line">
              {results.overall.slice(0, 10).map((row) => (
                <li key={row.member.id}>
                  <LeaderboardRowView row={row} tierNames={tierNames} />
                </li>
              ))}
            </ol>
          </Panel>
        ) : (
          <p className="text-sm text-secondary">Nobody ranked this month.</p>
        )}
      </section>

      {results.chapterCup.length > 0 && (
        <section aria-labelledby="results-cup" className="flex flex-col gap-2">
          <h3 id="results-cup" className="text-md font-semibold text-ink">
            Chapter Cup
          </h3>
          <p className="text-xs text-secondary">Average points per active member.</p>
          <Panel className="overflow-hidden p-0">
            <ol className="flex flex-col divide-y divide-line">
              {results.chapterCup.map((row) => (
                <li key={row.chapter.id} className="flex items-center gap-3 px-4 py-3 max-sm:px-3">
                  <span className="w-7 shrink-0 text-center text-md font-semibold text-secondary tabular-nums">{row.rank}</span>
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                    <Icon name="globe" size={16} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <Link href={`/chapters/${row.chapter.slug}`} className="truncate text-sm font-medium text-ink hover:underline">
                      {row.chapter.name}
                    </Link>
                    <span className="text-xs text-secondary">{t("{count} active members", { count: row.activeMembers })}</span>
                  </span>
                  <span className="shrink-0 text-end">
                    <span className="block text-md font-semibold text-ink tabular-nums">{row.avgPoints.toLocaleString(intl, { maximumFractionDigits: 1 })}</span>
                    <span className="text-xs text-secondary">{t("avg. points")}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Panel>
        </section>
      )}
    </div>
  );
}

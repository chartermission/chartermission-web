"use client";

import type { ReactNode } from "react";
import type { CompetitionRulesView } from "@chartermission/contracts";
import { Icon, Panel, cn, type IconName } from "@chartermission/ui";
import { useIntlTag, useT } from "@/i18n/client";
import { ACTION_LABELS, POINTS_BOARD_LABELS } from "./format";
import { TierChip } from "./parts";

function Section({ id, icon, title, description, children }: { id: string; icon: IconName; title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <Panel aria-labelledby={`${id}-heading`} id={id} className="flex scroll-mt-24 flex-col gap-4 p-5 max-sm:p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
          <Icon name={icon} size={18} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`${id}-heading`} className="text-h3 text-ink">
            {title}
          </h2>
          {description && <div className="text-sm text-secondary">{description}</div>}
        </div>
      </div>
      {children}
    </Panel>
  );
}

/** "How it works": the live rules from the configurator (GET /competition/rules). */
export function RulesView({ rules }: { rules: CompetitionRulesView }) {
  const t = useT();
  const intl = useIntlTag();
  const seasonEnd = new Date(`${rules.foundingSeasonEndsOn}T12:00:00Z`).toLocaleDateString(intl, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const e = rules.eligibility;

  return (
    <div className="flex flex-col gap-5">
      <Panel className="flex flex-col gap-2 bg-gradient-to-r from-primary-dark via-primary to-primary-light p-5 text-inverse">
        <p className="text-label font-semibold tracking-wide uppercase opacity-80">{t("Season")}</p>
        <p className="text-h2">{t(rules.seasonName)}</p>
        <p className="text-sm opacity-90">{t("Founding statuses can be earned until {date}.", { date: seasonEnd })}</p>
      </Panel>

      <Section
        id="boards"
        icon="trending"
        title={t("Four boards")}
        description={t("Overall adds up everything. Contributors, Referrers and Learners each count one kind of taking part. Every board has this week, this month and all time, for all of Africa, your chapter and your country.")}
      >
        <ul className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
          {[
            { icon: "trending" as const, title: "Overall", text: "All your points, from every board." },
            { icon: "message" as const, title: "Contributors", text: "Posts, comments, reactions on your posts, helpful answers and hosting events." },
            { icon: "user-plus" as const, title: "Referrers", text: "Colleagues you invite who join and become active." },
            { icon: "book" as const, title: "Learners", text: "Events you register for and attend, and certificates you earn." },
          ].map((board) => (
            <li key={board.title} className="flex items-start gap-2.5 rounded-lg bg-surface p-3">
              <Icon name={board.icon} size={18} className="mt-0.5 shrink-0 text-primary" />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium text-ink">{t(board.title)}</span>
                <span className="text-xs text-secondary">{t(board.text)}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-secondary">
          The weekly board starts again every Monday. Ties go to the member with more activated invitees, then more helpful answers, then whoever reached the score first.
        </p>
      </Section>

      <Section id="points" icon="plus" title={t("How you earn points")} description={t("Up to {count} points a day count from capped actions. Actions outside the cap always count in full.", { count: rules.dailyCap })}>
        <div className="-mx-5 overflow-x-auto px-5 max-sm:-mx-4 max-sm:px-4">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-line text-start text-xs font-medium text-secondary">
                <th scope="col" className="pb-2 text-start font-medium">
                  Action
                </th>
                <th scope="col" className="pb-2 text-end font-medium">
                  Points
                </th>
                <th scope="col" className="pb-2 ps-4 text-start font-medium">
                  Board
                </th>
                <th scope="col" className="pb-2 ps-4 text-start font-medium">
                  Daily cap
                </th>
                <th scope="col" className="pb-2 ps-4 text-start font-medium">
                  Limit per day
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rules.actions.map((action) => (
                <tr key={action.action}>
                  <th scope="row" className="py-2.5 pe-4 text-start font-medium text-ink">
                    {t(action.label || ACTION_LABELS[action.action])}
                  </th>
                  <td className="py-2.5 text-end font-semibold text-primary tabular-nums">+{action.points.toLocaleString(intl)}</td>
                  <td className="py-2.5 ps-4 text-body">{t(POINTS_BOARD_LABELS[action.board])}</td>
                  <td className="py-2.5 ps-4 text-body">{action.capped ? t("Counts") : t("Outside the cap")}</td>
                  <td className="py-2.5 ps-4 text-body tabular-nums">{action.maxPerDay === null ? "—" : t("{count} a day", { count: action.maxPerDay })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-secondary">
          Short comments and posts, comments on your own posts and repeated reactions from the same member earn nothing. Deleted or removed content takes its points back.
        </p>
      </Section>

      {rules.streak.length > 0 && (
        <Section id="streaks" icon="flame" title={t("Streaks")} description={t("Visit on consecutive days to build a streak. Each milestone adds a bonus, and the cycle starts again after the last one.")}>
          <ol className="flex flex-wrap gap-2.5">
            {rules.streak.map((milestone) => (
              <li key={milestone.days} className="flex flex-col items-center gap-0.5 rounded-lg border border-line px-4 py-2.5">
                <span className="text-sm font-medium text-ink">{t("{count} days in a row", { count: milestone.days })}</span>
                <span className="text-md font-semibold text-primary tabular-nums">+{milestone.points.toLocaleString(intl)}</span>
              </li>
            ))}
          </ol>
        </Section>
      )}

      <Section id="levels" icon="target" title={t("Levels")} description={t("Your level follows your total points and never goes down.")}>
        <ol className="grid grid-cols-3 gap-2.5 max-md:grid-cols-2">
          {[...rules.levels]
            .sort((a, b) => a.minPoints - b.minPoints)
            .map((level, index) => (
              <li key={level.key} className="flex items-center gap-3 rounded-lg bg-surface p-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-inverse tabular-nums">{index + 1}</span>
                <span className="flex flex-col">
                  <span className="text-sm font-medium text-ink">{t(level.name)}</span>
                  <span className="text-xs text-secondary">{t("From {count} points", { count: level.minPoints })}</span>
                </span>
              </li>
            ))}
        </ol>
      </Section>

      <Section id="tiers" icon="verified" title={t("Monthly tiers and rewards")} description={t("On the 1st the month locks and the overall board sets each member’s tier. The team reviews the top ranks, then publishes the winners.")}>
        <ul className="flex flex-col gap-3">
          {[...rules.tiers]
            .sort((a, b) => a.fromRank - b.fromRank)
            .map((tier) => (
              <li key={tier.key} className={cn("flex flex-col gap-2 rounded-lg border p-4", tier.key === "T5" ? "border-[#d9a521]/50 bg-[#fffaeb]" : "border-line")}>
                <div className="flex flex-wrap items-center gap-2">
                  <TierChip tier={tier.key} name={tier.name} />
                  <span className="text-sm font-medium text-ink">{t("Ranks {from} to {to}", { from: tier.fromRank, to: tier.toRank })}</span>
                  {tier.badgeLabel && (
                    <span className="text-xs text-secondary">
                      {tier.badgePermanent ? t("{badge} badge, kept for good", { badge: t(tier.badgeLabel) }) : t("{badge} badge for {count} days", { badge: t(tier.badgeLabel), count: tier.badgeDays })}
                    </span>
                  )}
                </div>
                {tier.rewards.length > 0 && (
                  <ul className="flex flex-col gap-1 ps-1">
                    {tier.rewards.map((reward) => (
                      <li key={reward} className="flex items-start gap-2 text-sm text-body">
                        <Icon name="check" size={14} className="mt-1 shrink-0 text-primary" />
                        {t(reward)}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
        </ul>
        <ul className="flex flex-col gap-1.5 text-sm text-body">
          <li className="flex items-start gap-2">
            <Icon name="megaphone" size={16} className="mt-0.5 shrink-0 text-primary" />
            Top Voice: first on the monthly Contributors board. Each chapter has its own Chapter Top Voice.
          </li>
          <li className="flex items-start gap-2">
            <Icon name="globe" size={16} className="mt-0.5 shrink-0 text-primary" />
            Chapter Cup: chapters ranked by average points per active member. Your home chapter is the one you count for.
          </li>
          <li className="flex items-start gap-2">
            <span aria-hidden="true" className="mt-0.5 size-4 shrink-0 rounded-full shadow-[0_0_0_2px_#d9a521,0_0_0_3px_#a87a0c]" />
            A gold frame around your photo for 30 days as Member of the Month, and a gold ring for a Top 20 finish two months in a row.
          </li>
        </ul>
      </Section>

      <Section id="eligibility" icon="check" title={t("Who can rank")}>
        <ul className="flex flex-col gap-1.5 text-sm text-body">
          {e.minAccountAgeDays > 0 && <li>{t("Your account is at least {count} days old.", { count: e.minAccountAgeDays })}</li>}
          {e.requireEmailVerified && <li>{t("Your email address is verified.")}</li>}
          {e.minProfilePercent > 0 && <li>{t("Your profile is at least {percent}% complete.", { percent: e.minProfilePercent })}</li>}
          {e.winnersMustBeVerified && <li>{t("To win a tier reward or Top Voice you also need the green Verified badge.")}</li>}
        </ul>
      </Section>

      <Section id="fair-play" icon="shield" title={t("Fair play")}>
        <ul className="flex flex-col gap-1.5 text-sm text-body">
          {e.excludeStaff && <li>Charter Mission team accounts show as “Team” and never rank.</li>}
          <li>Fake accounts, self-referrals, reaction rings and copied posts earn nothing, and their points are reversed.</li>
          <li>The team reviews the top of every month before winners are published, and looks at sudden spikes.</li>
          <li>Every point has a reason in your points history. You can appeal a reversal once.</li>
          <li>Charter Mission is non-partisan: political campaigning earns no points and may be removed.</li>
        </ul>
      </Section>
    </div>
  );
}

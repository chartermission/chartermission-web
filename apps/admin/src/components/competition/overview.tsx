"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import type { CompetitionOverview } from "@chartermission/contracts";
import { Chip, Icon, cn, type IconName } from "@chartermission/ui";
import { FormNotice } from "@/components/form-field";
import { EmptyState } from "@/components/states";
import { useIntlTag, useT } from "@/i18n/client";
import { ACTION_LABELS, TIER_TONE, periodLabel } from "@/lib/competition";
import { MemberCell } from "./member-cell";

function Tile({ label, value, sub, href, icon, alert }: { label: string; value: string; sub?: ReactNode; href?: string; icon: IconName; alert?: boolean }) {
  const body = (
    <>
      <dt className="flex items-center gap-2 text-sm text-secondary">
        <Icon name={icon} size={16} className={alert ? "text-warning" : "text-secondary"} />
        {label}
      </dt>
      <dd className="text-h2 text-ink tabular-nums">{value}</dd>
      {sub && <dd className="text-xs text-secondary">{sub}</dd>}
    </>
  );
  const box = "flex min-w-0 flex-col gap-1.5 rounded-card border bg-card p-4";
  return href ? (
    <Link href={href} className={cn(box, alert ? "border-warning/50 hover:bg-warning-light/40" : "border-line hover:bg-surface")}>
      {body}
    </Link>
  ) : (
    <div className={cn(box, "border-line")}>{body}</div>
  );
}

const QUICK_LINKS: { href: string; label: string; note: string; icon: IconName }[] = [
  { href: "/competition/configurator", label: "Configurator", note: "Points, caps, levels, tiers and schedule.", icon: "edit" },
  { href: "/competition/leaderboards", label: "Leaderboards", note: "Any board, period and scope, live or past.", icon: "chart" },
  { href: "/competition/review", label: "Monthly review", note: "Check flags and publish the month’s results.", icon: "clipboard" },
  { href: "/competition/appeals", label: "Appeals", note: "Members asking for reversed points back.", icon: "flag" },
  { href: "/competition/statuses", label: "Statuses", note: "Top Voice, Podium, gold frame and other honours.", icon: "verified" },
  { href: "/competition/members", label: "Member points", note: "Look up a member, adjust or reverse points.", icon: "user" },
];

/** GET /admin/competition/overview. */
export function CompetitionOverviewView({ data }: { data: CompetitionOverview }) {
  const t = useT();
  const tag = useIntlTag();
  const numbers = new Intl.NumberFormat(tag);
  const byAction = [...data.pointsByAction].sort((a, b) => b.points - a.points);
  const maxPoints = Math.max(1, ...byAction.map((a) => Math.abs(a.points)));

  return (
    <div className="flex flex-col gap-5">
      {!data.enabled && (
        <FormNotice tone="warning">
          {t("The competition is switched off: nobody earns points and the leaderboards are hidden from members.")}{" "}
          <Link href="/competition/configurator" className="font-medium text-primary hover:underline">
            {t("Open the configurator")}
          </Link>
        </FormNotice>
      )}

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile
          icon="calendar"
          label={t("Taking part this week")}
          value={numbers.format(data.week.participants)}
          sub={t("{points} points · {period}", { points: numbers.format(data.week.points), period: periodLabel(data.week.periodKey, tag, t) })}
        />
        <Tile
          icon="calendar"
          label={t("Taking part this month")}
          value={numbers.format(data.month.participants)}
          sub={t("{points} points · {period}", { points: numbers.format(data.month.points), period: periodLabel(data.month.periodKey, tag, t) })}
        />
        <Tile icon="flag" label={t("Appeals waiting")} value={numbers.format(data.pendingAppeals)} href="/competition/appeals" alert={data.pendingAppeals > 0} />
        <Tile
          icon="shield"
          label={t("Open fair-play flags")}
          value={numbers.format(data.openFlags)}
          sub={t("{count} periods in review", { count: data.periodsInReview })}
          href="/competition/review"
          alert={data.openFlags > 0 || data.periodsInReview > 0}
        />
      </dl>

      {data.membersWithoutHomeChapter > 0 && (
        <FormNotice tone="info">
          {t("{count} members haven’t chosen a home chapter yet, so they don’t count on chapter boards or in the Chapter Cup.", { count: data.membersWithoutHomeChapter })}
        </FormNotice>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <section aria-labelledby="top-now" className="flex min-w-0 flex-col rounded-card border border-line bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 id="top-now" className="text-h3 text-ink">
              Top 10 this month
            </h2>
            <Link href="/competition/leaderboards" className="text-sm font-medium text-primary hover:underline">
              All leaderboards
            </Link>
          </div>
          {data.topNow.length === 0 ? (
            <EmptyState icon="chart" title="Nobody has points this month yet" />
          ) : (
            <ol className="divide-y divide-line">
              {data.topNow.map((row) => (
                <li key={row.member.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="w-6 shrink-0 text-end font-semibold text-secondary tabular-nums">{row.rank}</span>
                  <span className="min-w-0 flex-1">
                    <MemberCell member={row.member} />
                  </span>
                  {row.tier && (
                    <Chip tone={TIER_TONE[row.tier]} className="px-2! py-0.5! text-xs!">
                      {row.tier}
                    </Chip>
                  )}
                  <span className="hidden text-xs text-secondary sm:inline">{row.level.name}</span>
                  <span className="w-20 shrink-0 text-end font-semibold text-ink tabular-nums">{numbers.format(row.points)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-labelledby="by-action" className="flex min-w-0 flex-col rounded-card border border-line bg-card">
          <div className="border-b border-line px-4 py-3">
            <h2 id="by-action" className="text-h3 text-ink">
              Points by action this month
            </h2>
          </div>
          {byAction.length === 0 ? (
            <p className="px-4 py-6 text-sm text-secondary">No points earned this month yet.</p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Points earned this month by action</caption>
              <thead className="bg-muted text-label text-secondary uppercase">
                <tr>
                  <th scope="col" className="py-2 ps-4 pe-2 text-start font-semibold">
                    Action
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-semibold">
                    Times
                  </th>
                  <th scope="col" className="py-2 ps-2 pe-4 text-end font-semibold">
                    Points
                  </th>
                </tr>
              </thead>
              <tbody>
                {byAction.map((row) => (
                  <tr key={row.action} className="border-t border-line">
                    <td className="py-2 ps-4 pe-2">
                      <span className="flex flex-col gap-1">
                        <span className="text-ink">{t(ACTION_LABELS[row.action])}</span>
                        <span aria-hidden="true" className="block h-1.5 rounded-full bg-primary-tint">
                          <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round((Math.abs(row.points) / maxPoints) * 100)}%` }} />
                        </span>
                      </span>
                    </td>
                    <td className="px-2 py-2 text-end text-secondary tabular-nums">{numbers.format(row.entries)}</td>
                    <td className="py-2 ps-2 pe-4 text-end font-semibold text-ink tabular-nums">{numbers.format(row.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section aria-labelledby="quick-links" className="flex flex-col gap-3">
        <h2 id="quick-links" className="text-h3 text-ink">
          Manage
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {QUICK_LINKS.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className="flex h-full items-start gap-3 rounded-card border border-line bg-card p-4 hover:bg-surface">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-primary">
                  <Icon name={link.icon} size={18} />
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-ink">{t(link.label)}</span>
                  <span className="text-xs text-secondary">{t(link.note)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

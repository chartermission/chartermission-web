"use client";

import Link from "next/link";
import type { CompetitionMe, LeaderboardRow, LevelProgress, RankSummary, StatusAwardView, TierKey } from "@chartermission/contracts";
import { Icon, VerifiedBadge, cn } from "@chartermission/ui";
import { MemberAvatar } from "@/components/social/post-parts";
import { NoTranslate } from "@/i18n/auto";
import { useIntlTag, useT } from "@/i18n/client";
import { TIER_NAMES, TIER_TONE, eligibilityHref } from "./format";

/** A tier as a small pill ("Finalist"); the name comes from the configurator when given. */
export function TierChip({ tier, name, size = "default", className }: { tier: TierKey; name?: string; size?: "default" | "small"; className?: string }) {
  const t = useT();
  const label = name ?? TIER_NAMES[tier];
  return (
    <span
      title={t("Tier {tier}", { tier: tier.slice(1) })}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full font-medium whitespace-nowrap ring-1 ring-inset",
        size === "small" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm",
        TIER_TONE[tier],
        className,
      )}
    >
      {tier === "T5" && <Icon name="verified" size={size === "small" ? 12 : 14} />}
      {label}
    </span>
  );
}

/** Level name and a bar to the next level. */
export function LevelBar({ level, total, compact = false }: { level: LevelProgress; total: number; compact?: boolean }) {
  const t = useT();
  const from = level.current.minPoints;
  const to = level.next?.minPoints ?? null;
  const percent = to === null ? 100 : Math.max(0, Math.min(100, Math.round(((total - from) / Math.max(1, to - from)) * 100)));
  return (
    <div className="flex flex-col gap-1.5">
      <p className={cn("flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5", compact ? "text-xs" : "text-sm")}>
        <span className="font-medium text-ink">{t("Level: {level}", { level: t(level.current.name) })}</span>
        <span className="text-secondary">
          {level.next ? t("{count} points to {level}", { count: level.toNext, level: t(level.next.name) }) : t("Top level reached")}
        </span>
      </p>
      <div
        role="progressbar"
        aria-label={t("Progress to the next level")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className={cn("w-full overflow-hidden rounded-full bg-muted", compact ? "h-1.5" : "h-2")}
      >
        <span className="block h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** "45 points to Top 10", "You’re in the Top 10", or nothing yet. */
export function GapLine({ rank, className }: { rank: RankSummary; className?: string }) {
  const t = useT();
  let text: string | null = null;
  if (rank.rank !== null && rank.rank <= 10) text = rank.rank === 1 ? t("You’re number one") : t("You’re in the Top 10");
  else if (rank.gapToTop10 !== null) text = t("{count} points to Top 10", { count: rank.gapToTop10 });
  if (!text) return null;
  return <p className={cn("text-sm font-medium text-primary", className)}>{text}</p>;
}

/** Checklist of what still keeps the member off the boards, each linked to where to fix it. */
export function EligibilityChecklist({ items, className }: { items: CompetitionMe["eligibility"]; className?: string }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border border-line bg-surface p-3.5", className)}>
      <p className="text-sm font-semibold text-ink">To appear on the boards</p>
      <ul className="flex flex-col gap-1.5">
        {items.map((item) => {
          const href = item.done ? null : eligibilityHref(item.key);
          return (
            <li key={item.key} className="flex items-start gap-2 text-sm">
              <span
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full",
                  item.done ? "bg-success text-inverse" : "border border-line-strong bg-card",
                )}
              >
                {item.done && <Icon name="check" size={11} />}
              </span>
              <span className={cn("min-w-0 flex-1", item.done ? "text-secondary line-through decoration-line-strong" : "text-body")}>
                {t(item.label)}
                <span className="sr-only">{item.done ? t("(done)") : t("(to do)")}</span>
              </span>
              {href && (
                <Link href={href} className="shrink-0 text-xs font-medium text-primary-light hover:underline">
                  Fix this
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** One leaderboard row: rank, photo (with honours), name, chapter, level, tier and points. */
export function LeaderboardRowView({ row, tierNames, pinned = false }: { row: LeaderboardRow; tierNames?: Partial<Record<TierKey, string>>; pinned?: boolean }) {
  const t = useT();
  const intl = useIntlTag();
  const top3 = row.rank <= 3;
  return (
    <div
      className={cn(
        "flex items-center gap-3 px-4 py-3 max-sm:gap-2.5 max-sm:px-3",
        row.isMe && "bg-primary-tint-2",
        pinned && "rounded-card border border-primary/30 bg-primary-tint-2",
      )}
    >
      <span
        className={cn(
          "flex w-9 shrink-0 justify-center text-md font-semibold tabular-nums",
          top3 ? "text-[#a87a0c]" : "text-secondary",
        )}
      >
        <span className="sr-only">{t("Rank")} </span>
        {row.rank.toLocaleString(intl)}
      </span>
      <MemberAvatar member={row.member} size={40} link />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1">
          <Link href={`/${row.member.handle}`} className="truncate text-md font-medium text-ink hover:underline">
            <NoTranslate>{row.member.name}</NoTranslate>
          </Link>
          {row.member.verified && <VerifiedBadge size={16} className="shrink-0" label="Verified" />}
          {row.isMe && <span className="shrink-0 rounded-full bg-primary px-1.5 py-px text-[11px] font-semibold text-inverse">{t("You")}</span>}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-secondary">
          {row.chapter && (
            <Link href={`/chapters/${row.chapter.slug}`} className="truncate hover:underline">
              {row.chapter.name}
            </Link>
          )}
          {row.chapter && <span aria-hidden="true">·</span>}
          <span>{t(row.level.name)}</span>
        </span>
      </div>
      {row.tier && <TierChip tier={row.tier} name={tierNames?.[row.tier]} size="small" className="max-sm:hidden" />}
      <span className="flex w-20 shrink-0 flex-col items-end max-sm:w-16">
        <span className="text-md font-semibold text-ink tabular-nums">{row.points.toLocaleString(intl)}</span>
        <span className="text-xs text-secondary">{t("points")}</span>
      </span>
    </div>
  );
}

/** Active statuses as chips, then the permanent stamps ("Top Voice · Mar 2027"). */
export function StatusChips({ statuses, size = "default", className }: { statuses: StatusAwardView[]; size?: "default" | "small"; className?: string }) {
  const t = useT();
  const intl = useIntlTag();
  // The avatar shows the gold itself, and search highlighting is not a badge.
  const shown = statuses.filter((s) => s.kind !== "gold_frame" && s.kind !== "gold_ring" && s.kind !== "search_highlight");
  const active = shown.filter((s) => s.active && s.endsAt !== null);
  const stamps = shown.filter((s) => s.endsAt === null);
  if (!active.length && !stamps.length) return null;
  const month = (key: string | null) => {
    const m = key && /^(\d{4})-(\d{2})$/.exec(key);
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)).toLocaleDateString(intl, { month: "short", year: "numeric", timeZone: "UTC" }) : null;
  };
  const small = size === "small";
  const chip = "inline-flex items-center gap-1 rounded-full font-medium whitespace-nowrap ring-1 ring-inset";
  const pad = small ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm";
  return (
    <ul aria-label={t("Competition statuses")} className={cn("flex flex-wrap gap-1.5", className)}>
      {active.map((s) => (
        <li key={s.id}>
          <span
            title={s.chapter ? t("{label} in {chapter}", { label: t(s.label), chapter: s.chapter.name }) : t(s.label)}
            className={cn(chip, pad, s.kind === "member_of_month" || s.kind === "top_voice" ? "bg-[#fdf3d7] text-[#7a5a06] ring-[#d9a521]/50" : "bg-primary-tint text-primary ring-primary/20")}
          >
            <Icon name={s.kind === "top_voice" || s.kind === "chapter_top_voice" ? "megaphone" : "verified"} size={small ? 12 : 14} />
            {t(s.label)}
            {s.chapter && <span className="font-normal opacity-80">· {s.chapter.name}</span>}
          </span>
        </li>
      ))}
      {stamps.map((s) => {
        const when = month(s.periodKey);
        return (
          <li key={s.id}>
            <span className={cn(chip, pad, "bg-card text-body ring-line-strong")}>
              <Icon name="check" size={small ? 12 : 14} className="text-[#a87a0c]" />
              {when ? t("{label} · {month}", { label: t(s.label), month: when }) : t(s.label)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

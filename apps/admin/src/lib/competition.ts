import type {
  AdminPeriodRow,
  FairPlayFlagView,
  LeaderboardBoard,
  LeaderboardPeriod,
  LeaderboardScope,
  PeriodStatus,
  PointsAction,
  PointsBoard,
  StatusAwardKind,
  TierKey,
} from "@chartermission/contracts";
import type { ChipTone } from "@chartermission/ui";
import { webHref } from "@/lib/navigation";

/*
 * Labels and small helpers for the Competition section (CM-MP-002). Every sentence here is
 * English; the console's dictionaries translate them where they are shown.
 */

export const ACTION_LABELS: Record<PointsAction, string> = {
  daily_visit: "Daily visit",
  post: "Post",
  comment: "Comment",
  reaction_received: "Reaction received",
  helpful_answer: "Helpful answer",
  event_host: "Hosting an event",
  event_register: "Registering for an event",
  event_attend: "Attending an event",
  lesson_complete: "Lesson completed",
  course_complete: "Course completed",
  certificate: "Exam certificate",
  invite_signup: "Invited member signs up",
  invite_activated: "Invited member activated",
  streak_bonus: "Streak bonus",
  manual_adjustment: "Manual adjustment",
};

/** One line under each rule in the configurator. */
export const ACTION_NOTES: Partial<Record<PointsAction, string>> = {
  daily_visit: "First visit of the day.",
  post: "A published post that passes the quality rules.",
  comment: "A comment that passes the quality rules.",
  reaction_received: "Someone reacts to the member’s post.",
  helpful_answer: "An answer marked as helpful.",
  event_host: "Hosting an event that took place.",
  event_attend: "Recorded automatically, or marked by the host.",
  lesson_complete: "Waiting for Charter Center: no lessons are reported yet.",
  course_complete: "Waiting for Charter Center: no courses are reported yet.",
  certificate: "Passing a Charter Mission exam.",
  invite_signup: "Someone joins with the member’s invitation.",
  invite_activated: "The invited member meets the activation rules below.",
};

export const POINTS_BOARD_LABELS: Record<PointsBoard, string> = {
  presence: "Presence",
  contributors: "Contributors",
  referrers: "Referrers",
  learners: "Learners",
};

export const BOARD_LABELS: Record<LeaderboardBoard, string> = {
  overall: "Overall",
  contributors: "Contributors",
  referrers: "Referrers",
  learners: "Learners",
};

export const PERIOD_LABELS: Record<LeaderboardPeriod, string> = { week: "Week", month: "Month", all: "All time" };

export const SCOPE_LABELS: Record<LeaderboardScope, string> = { africa: "Africa", chapter: "Chapter", country: "Country" };

export const STATUS_KIND_LABELS: Record<StatusAwardKind, string> = {
  top_voice: "Top Voice",
  chapter_top_voice: "Chapter Top Voice",
  member_of_month: "Member of the Month",
  podium: "Podium",
  tier_badge: "Tier badge",
  gold_frame: "Gold frame",
  gold_ring: "Gold ring",
  search_highlight: "Search highlight",
  chapter_cup: "Chapter Cup",
};

/** Kinds that belong to one chapter. */
export const CHAPTER_STATUS_KINDS: readonly StatusAwardKind[] = ["chapter_top_voice", "chapter_cup"];

export const FLAG_KIND_LABELS: Record<FairPlayFlagView["kind"], string> = {
  spike: "Points spike",
  manual: "Added by the team",
  unverified_winner: "Winner not verified",
  duplicate: "Possible duplicate account",
};

export const FLAG_STATUS_CHIP: Record<FairPlayFlagView["status"], { label: string; tone: ChipTone }> = {
  open: { label: "Open", tone: "warning" },
  cleared: { label: "Cleared", tone: "success" },
  actioned: { label: "Points reversed", tone: "error" },
};

export const PERIOD_STATUS_CHIP: Record<PeriodStatus, { label: string; tone: ChipTone }> = {
  open: { label: "Open", tone: "neutral" },
  in_review: { label: "In review", tone: "warning" },
  published: { label: "Published", tone: "success" },
};

export const APPEAL_STATUS_CHIP: Record<"pending" | "upheld" | "overturned", { label: string; tone: ChipTone }> = {
  pending: { label: "Waiting", tone: "warning" },
  upheld: { label: "Reversal upheld", tone: "neutral" },
  overturned: { label: "Points restored", tone: "success" },
};

export const PERIOD_KIND_LABELS: Record<AdminPeriodRow["kind"], string> = { week: "Week", month: "Month" };

/** schedule.weekStartsOn: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

/** Time zones offered first in the configurator; any other IANA name can be typed in. */
export const COMMON_TIME_ZONES = [
  "UTC",
  "Africa/Lagos",
  "Africa/Accra",
  "Africa/Nairobi",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "Africa/Casablanca",
  "Africa/Addis_Ababa",
  "Africa/Kinshasa",
  "Africa/Dakar",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
] as const;

/** True when the browser knows the zone (a typo would shift every day boundary). */
export function isKnownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const TIER_TONE: Record<TierKey, ChipTone> = { T5: "success", T4: "info", T3: "hashtag", T2: "neutral", T1: "neutral" };

/** "2027-03" → "March 2027"; "2027-W03" → "Week 3, 2027". Anything else is returned as given. */
export function periodLabel(key: string | null | undefined, tag = "en-GB", t?: (key: string, vars?: Record<string, string | number>) => string): string {
  if (!key) return "";
  const month = /^(\d{4})-(\d{2})$/.exec(key);
  if (month) {
    return new Intl.DateTimeFormat(tag, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1)));
  }
  const week = /^(\d{4})-W(\d{2})$/.exec(key);
  if (week) {
    const vars = { week: Number(week[2]), year: week[1]! };
    return t ? t("Week {week}, {year}", vars) : `Week ${vars.week}, ${vars.year}`;
  }
  return key;
}

/** ISO week key ("2027-W03") of a date. */
export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** "2027-03" of a date. */
export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The last finished week or month: what "Lock a period" suggests. */
export function previousPeriodKey(kind: "week" | "month", now = new Date()): string {
  if (kind === "month") return monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  return isoWeekKey(new Date(now.getTime() - 7 * 86_400_000));
}

export const PERIOD_KEY_PATTERN: Record<"week" | "month", RegExp> = { week: /^\d{4}-W\d{2}$/, month: /^\d{4}-\d{2}$/ };

/** Signed points: "+20", "−5". */
export function signedPoints(points: number, format: Intl.NumberFormat): string {
  if (points > 0) return `+${format.format(points)}`;
  if (points < 0) return `−${format.format(Math.abs(points))}`;
  return format.format(0);
}

/** A points entry's link: the API gives member-site paths ("/posts/…"), opened on the site. */
export const entryHref = (href: string) => (href.startsWith("/") ? webHref(href) : href);

/** Where a member's points open in the console. */
export const memberPointsHref = (handleOrId: string) => `/competition/members?member=${encodeURIComponent(handleOrId)}`;

/** A page's data, or the message to show when it couldn't be loaded. */
export type Loaded<T> = { ok: true; data: T } | { ok: false; message: string };

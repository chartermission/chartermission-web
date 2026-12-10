import type { CompetitionMe, RankSummary, CompetitionRulesView, LeaderboardBoard, LeaderboardPeriod, LeaderboardScope, PointsAction, PointsBoard, TierKey } from "@chartermission/contracts";
import type { IconName } from "@chartermission/ui";

/*
 * Labels and links shared by the competition screens. Plain module (no hooks): server pages and
 * client components both import it. Labels are English sentences the dictionaries translate,
 * so print them as JSX text or pass them through t().
 */

export const BOARDS: { value: LeaderboardBoard; label: string; icon: IconName }[] = [
  { value: "overall", label: "Overall", icon: "trending" },
  { value: "contributors", label: "Contributors", icon: "message" },
  { value: "referrers", label: "Referrers", icon: "user-plus" },
  { value: "learners", label: "Learners", icon: "book" },
];

export const PERIODS: { value: LeaderboardPeriod; label: string }[] = [
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

export const SCOPES: { value: LeaderboardScope; label: string }[] = [
  { value: "africa", label: "All of Africa" },
  { value: "chapter", label: "My chapter" },
  { value: "country", label: "My country" },
];

/** Ledger boards (points history filter): presence is the daily visit and streaks. */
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

/** Fallback when the API sends no label for an action. */
export const ACTION_LABELS: Record<PointsAction, string> = {
  daily_visit: "Daily visit",
  post: "Publish a post",
  comment: "Comment on a post",
  reaction_received: "Reaction on your post",
  helpful_answer: "Helpful answer",
  event_host: "Host an event",
  event_register: "Register for an event",
  event_attend: "Attend an event",
  lesson_complete: "Complete a lesson",
  course_complete: "Complete a course",
  certificate: "Earn a certificate",
  invite_signup: "Invited member joins",
  invite_activated: "Invited member becomes active",
  streak_bonus: "Streak bonus",
  manual_adjustment: "Adjustment by the team",
};

/** Default tier names (the configurator can rename them; the API's names win when it sends them). */
export const TIER_NAMES: Record<TierKey, string> = {
  T5: "Award zone",
  T4: "Finalist",
  T3: "Qualifier",
  T2: "Contender",
  T1: "Rising",
};

/** Tier chip colours: the Award zone stands out, the others step down. */
export const TIER_TONE: Record<TierKey, string> = {
  T5: "bg-[#fdf3d7] text-[#7a5a06] ring-[#d9a521]/50",
  T4: "bg-primary-tint text-primary ring-primary/20",
  T3: "bg-info-light text-info ring-info/25",
  T2: "bg-accent-light text-accent-hover ring-accent/20",
  T1: "bg-muted text-body ring-line-strong",
};

export function isBoard(value: unknown): value is LeaderboardBoard {
  return value === "overall" || value === "contributors" || value === "referrers" || value === "learners";
}
export function isPeriod(value: unknown): value is LeaderboardPeriod {
  return value === "week" || value === "month" || value === "all";
}
export function isScope(value: unknown): value is LeaderboardScope {
  return value === "africa" || value === "chapter" || value === "country";
}
export function isPointsBoard(value: unknown): value is PointsBoard {
  return value === "presence" || value === "contributors" || value === "referrers" || value === "learners";
}

export type LeaderboardParams = { board: LeaderboardBoard; period: LeaderboardPeriod; scope: LeaderboardScope };

/** /leaderboard with the defaults left out, so the plain address is "this month, overall, Africa". */
export function leaderboardHref({ board, period, scope }: LeaderboardParams): string {
  const params = new URLSearchParams();
  if (board !== "overall") params.set("board", board);
  if (period !== "month") params.set("period", period);
  if (scope !== "africa") params.set("scope", scope);
  const qs = params.toString();
  return qs ? `/leaderboard?${qs}` : "/leaderboard";
}

/** Where a member fixes an eligibility item; keys come from the API ("email_verified", "profile"…). */
export function eligibilityHref(key: string): string | null {
  const k = key.toLowerCase();
  if (k.includes("email")) return "/settings";
  if (k.includes("profile")) return "/settings/profile";
  if (k.includes("verif")) return "/settings/verification";
  if (k.includes("chapter")) return "/settings#home-chapter";
  return null;
}

/** "+12" / "−5" with a real minus sign. */
export function signedPoints(points: number): string {
  return points > 0 ? `+${points.toLocaleString("en-GB")}` : points < 0 ? `−${Math.abs(points).toLocaleString("en-GB")}` : "0";
}

/** "2027-03" → a month name; "2027-W05" stays as a week label. */
export function periodLabel(intl: string, periodKey: string, weekLabel: (week: number, year: number) => string): string {
  const week = /^(\d{4})-W(\d{2})$/.exec(periodKey);
  if (week) return weekLabel(Number(week[2]), Number(week[1]));
  const month = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!month) return periodKey;
  return new Date(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1)).toLocaleDateString(intl, { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The month before "2027-03" ("2027-02"), and after. */
export function shiftMonth(periodKey: string, by: number): string {
  const [y, m] = periodKey.split("-").map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** GET /me/home-chapter and PUT /me/home-chapter. (Not in the contracts yet.) */
/** GET/PUT /me/home-chapter (contracts MyHomeChapter). */
export type HomeChapterState = import("@chartermission/contracts").MyHomeChapter;

/** The event viewer's check-in window (EventViewerState.checkIn, optional until the API sends it). */
export type EventCheckIn = NonNullable<import("@chartermission/contracts").EventDetail["viewer"]["checkIn"]>;

/** Tier key → the name the configurator gave it. */
export function tierNamesOf(rules: CompetitionRulesView | null): Partial<Record<TierKey, string>> | undefined {
  return rules ? Object.fromEntries(rules.tiers.map((tier) => [tier.key, tier.name])) : undefined;
}

/** The rank summary the header and the home card lead with: this month, overall, Africa. */
export function headlineRank(me: CompetitionMe, scope: RankSummary["scope"] = "africa"): RankSummary | null {
  return (
    me.ranks.find((r) => r.board === "overall" && r.period === "month" && r.scope === scope) ??
    me.ranks.find((r) => r.board === "overall" && r.period === "month") ??
    me.ranks[0] ??
    null
  );
}

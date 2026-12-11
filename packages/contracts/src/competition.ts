import { z } from "zod";
import { MemberRef } from "./common.js";

/*
 * Statuses and competition (CM-MP-002, Founding Season 2027): points (MP), levels, streaks,
 * leaderboards (4 boards × 3 periods × 3 scopes), monthly tiers, Top Voice, Chapter Cup,
 * fair-play review and appeals. Every number lives in CompetitionSettings, edited in the
 * admin console (Competition → Configurator) and stored in platform_settings.competition.
 */

/* ------------------------------------------------------------------ actions & boards */

/** The four boards. Overall is the sum of all of them, so it is not stored on a ledger row. */
export const PointsBoard = z.enum(["presence", "contributors", "referrers", "learners"]);
export type PointsBoard = z.infer<typeof PointsBoard>;

export const LeaderboardBoard = z.enum(["overall", "contributors", "referrers", "learners"]);
export type LeaderboardBoard = z.infer<typeof LeaderboardBoard>;

export const LeaderboardPeriod = z.enum(["week", "month", "all"]);
export type LeaderboardPeriod = z.infer<typeof LeaderboardPeriod>;

export const LeaderboardScope = z.enum(["africa", "chapter", "country"]);
export type LeaderboardScope = z.infer<typeof LeaderboardScope>;

/** Everything that can earn points. Streak bonuses are configured separately (streak.milestones). */
export const PointsAction = z.enum([
  "daily_visit",
  "post",
  "comment",
  "reaction_received",
  "helpful_answer",
  "event_host",
  "event_register",
  "event_attend",
  "lesson_complete",
  "course_complete",
  "certificate",
  "invite_signup",
  "invite_activated",
  "streak_bonus",
  "manual_adjustment",
]);
export type PointsAction = z.infer<typeof PointsAction>;

/** Actions with a rule in the configurator (streak bonuses and manual adjustments have their own settings). */
export const RULED_ACTIONS = [
  "daily_visit",
  "post",
  "comment",
  "reaction_received",
  "helpful_answer",
  "event_host",
  "event_register",
  "event_attend",
  "lesson_complete",
  "course_complete",
  "certificate",
  "invite_signup",
  "invite_activated",
] as const satisfies readonly PointsAction[];
export type RuledAction = (typeof RULED_ACTIONS)[number];

export const PointsRule = z.object({
  enabled: z.boolean(),
  points: z.number().int().min(0).max(10_000),
  board: PointsBoard,
  /** Counts towards the daily cap. Learning is outside it by default. */
  capped: z.boolean(),
  /** Most times this action can score in one day (null = no limit beyond the daily cap). */
  maxPerDay: z.number().int().min(1).max(1000).nullable(),
});
export type PointsRule = z.infer<typeof PointsRule>;

export const StreakMilestone = z.object({ days: z.number().int().min(2).max(366), points: z.number().int().min(0).max(10_000) });
export type StreakMilestone = z.infer<typeof StreakMilestone>;

export const Level = z.object({
  key: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/, "Lowercase letters, digits, - and _"),
  name: z.string().trim().min(1).max(60),
  minPoints: z.number().int().min(0),
});
export type Level = z.infer<typeof Level>;

export const TierKey = z.enum(["T5", "T4", "T3", "T2", "T1"]);
export type TierKey = z.infer<typeof TierKey>;

export const Tier = z.object({
  key: TierKey,
  name: z.string().trim().min(1).max(60),
  fromRank: z.number().int().min(1),
  toRank: z.number().int().min(1),
  /** Badge the tier awards for the month ("Top 10"); empty = none. */
  badgeLabel: z.string().trim().max(60),
  /** The badge stays on the profile for good (Top 10 / Top 20); otherwise it lasts badgeDays. */
  badgePermanent: z.boolean(),
  badgeDays: z.number().int().min(1).max(366),
  /** What the tier brings, shown to members (one line per reward). */
  rewards: z.array(z.string().trim().min(1).max(200)).max(12),
});
export type Tier = z.infer<typeof Tier>;

/* ------------------------------------------------------------------ the configurator */

export const CompetitionSettings = z
  .object({
    /** Master switch: off stops earning and hides the leaderboards (history is kept). */
    enabled: z.boolean(),
    seasonName: z.string().trim().min(1).max(80),
    /** Last day "Founding" statuses can be awarded (YYYY-MM-DD). */
    foundingSeasonEndsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Day boundaries (daily cap, streaks, weeks, months) follow this IANA time zone. */
    timeZone: z.string().trim().min(1).max(64),
    /** Daily cap on points from capped actions. */
    dailyCap: z.number().int().min(1).max(100_000),

    rules: z.object(Object.fromEntries(RULED_ACTIONS.map((a) => [a, PointsRule])) as Record<RuledAction, typeof PointsRule>),

    /** Quality rules that stop low-effort points. */
    quality: z.object({
      /** Comments shorter than this earn nothing. */
      commentMinChars: z.number().int().min(0).max(2000),
      /** Posts shorter than this (text only, no media) earn nothing. */
      postMinChars: z.number().int().min(0).max(5000),
      /** Comments on your own posts earn nothing. */
      ignoreOwnPostComments: z.boolean(),
      /** A post earns reaction points once per reacting member, however often they change it. */
      distinctReactorsOnly: z.boolean(),
      /** Most reaction points one member can give you in a day (anti reaction-ring). */
      maxReactionPointsFromOneMemberPerDay: z.number().int().min(1).max(100),
      /** Deleting or a moderator removing a post/comment takes its points back. */
      reverseOnRemoval: z.boolean(),
    }),

    streak: z.object({
      enabled: z.boolean(),
      milestones: z.array(StreakMilestone).max(12),
      /** After the last milestone, start the cycle again (30 days → 3 days …). */
      repeatAfterLast: z.boolean(),
    }),

    /** When an invited member counts as activated (the inviter's second award). */
    activation: z.object({
      minProfilePercent: z.number().int().min(0).max(100),
      requireFirstPost: z.boolean(),
      requireEmailVerified: z.boolean(),
    }),

    /** Event attendance recorded automatically. */
    attendance: z.object({
      /** Clicking Join on an online event (while it is open) records attendance. */
      onlineJoinClick: z.boolean(),
      /** In-person members can tap "I'm here" during the event. */
      inPersonSelfCheckIn: z.boolean(),
      /** Minutes before the start the event is open for joining / check-in. */
      opensMinutesBefore: z.number().int().min(0).max(240),
      /** Minutes after the end check-in stays open. */
      closesMinutesAfter: z.number().int().min(0).max(240),
    }),

    levels: z.array(Level).min(1).max(20),

    eligibility: z.object({
      minAccountAgeDays: z.number().int().min(0).max(365),
      requireEmailVerified: z.boolean(),
      minProfilePercent: z.number().int().min(0).max(100),
      /** Team accounts show as "Team" and never rank. */
      excludeStaff: z.boolean(),
      /** Winners (tiers T3+, Top Voice, Chapter Top Voice) must hold the green Verified badge. */
      winnersMustBeVerified: z.boolean(),
    }),

    tiers: z.array(Tier).min(1).max(5),

    topVoice: z.object({
      enabled: z.boolean(),
      /** Board Top Voice is read from. */
      board: LeaderboardBoard,
      chapterTopVoice: z.boolean(),
      /** Profile badge stays for the month; the "Top Voice · month" stamp is permanent. */
      badgeDays: z.number().int().min(1).max(366),
    }),

    honours: z.object({
      /** Gold frame around the photo for Rank 1 / Member of the Month. */
      goldFrameDays: z.number().int().min(0).max(366),
      /** Gold ring: held tier minRingTier or better this many months in a row. */
      goldRingMonths: z.number().int().min(1).max(12),
      goldRingMinTier: TierKey,
      /** Finalists are highlighted in member search for this many days. */
      searchHighlightDays: z.number().int().min(0).max(366),
      searchHighlightMinTier: TierKey,
    }),

    schedule: z.object({
      /** Day the weekly board resets: 1 = Monday … 7 = Sunday. */
      weekStartsOn: z.number().int().min(1).max(7),
      /** Last week's Top N on the home page. */
      homeWeeklyTopN: z.number().int().min(0).max(50),
      /** Working days the team has to review the month before results can be published. */
      reviewWorkingDays: z.number().int().min(0).max(10),
      /** Publish automatically when the review window ends with no open flags. */
      autoPublish: z.boolean(),
      /** Friday thank-you list as a draft in the content calendar. */
      fridayThanks: z.boolean(),
      fridayThanksTopN: z.number().int().min(1).max(50),
    }),

    fairPlay: z.object({
      /** Ranks reviewed every month. */
      reviewTopN: z.number().int().min(1).max(200),
      /** Flag a member whose last-3-days points exceed this × their daily average for the month. */
      spikeMultiplier: z.number().min(1).max(50),
      /** Members can appeal a reversal once. */
      appealsEnabled: z.boolean(),
      appealWindowDays: z.number().int().min(1).max(90),
    }),

    chapterCup: z.object({
      enabled: z.boolean(),
      /** A chapter needs this many active members to rank. */
      minActiveMembers: z.number().int().min(1).max(10_000),
      /** Active member = earned at least this many points in the month. */
      activeMinPoints: z.number().int().min(1).max(10_000),
    }),

    ambassadorInvite: z.object({
      enabled: z.boolean(),
      /** Invite to apply on reaching this level key (Champion). */
      levelKey: z.string(),
      activatedInvitees: z.number().int().min(1).max(10_000),
    }),

    verifiedFastTrack: z.object({
      enabled: z.boolean(),
      /** Unverified members in last week's Top N are invited to a quick identity check. */
      topN: z.number().int().min(1).max(100),
    }),

    homeChapter: z.object({
      /** Members must choose a home chapter (asked on sign-in until they do). */
      required: z.boolean(),
      /** Days between home chapter changes (0 = any time). */
      changeCooldownDays: z.number().int().min(0).max(366),
    }),
  })
  .superRefine((s, ctx) => {
    const keys = new Set<string>();
    s.levels.forEach((l, i) => {
      if (keys.has(l.key)) ctx.addIssue({ code: "custom", path: ["levels", i, "key"], message: "Each level needs its own key" });
      keys.add(l.key);
    });
    if (!s.levels.some((l) => l.minPoints === 0)) ctx.addIssue({ code: "custom", path: ["levels"], message: "One level must start at 0 points" });
    s.tiers.forEach((t, i) => {
      if (t.toRank < t.fromRank) ctx.addIssue({ code: "custom", path: ["tiers", i, "toRank"], message: "Ends before it starts" });
    });
    const sorted = [...s.tiers].sort((a, b) => a.fromRank - b.fromRank);
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i]!.fromRank <= sorted[i - 1]!.toRank)
        ctx.addIssue({ code: "custom", path: ["tiers"], message: `${sorted[i]!.key} overlaps ${sorted[i - 1]!.key}` });
    if (s.ambassadorInvite.enabled && !keys.has(s.ambassadorInvite.levelKey))
      ctx.addIssue({ code: "custom", path: ["ambassadorInvite", "levelKey"], message: "Pick one of the levels" });
  });
export type CompetitionSettings = z.infer<typeof CompetitionSettings>;

const rule = (points: number, board: PointsBoard, capped: boolean, maxPerDay: number | null = null): PointsRule => ({
  enabled: true,
  points,
  board,
  capped,
  maxPerDay,
});

/** Defaults from CM-MP-002 v1.3 (values the guide doesn't state are worked out from its "strong month" example). */
export const COMPETITION_DEFAULTS: CompetitionSettings = {
  enabled: true,
  seasonName: "Founding Season 2027",
  foundingSeasonEndsOn: "2027-12-31",
  timeZone: "UTC",
  dailyCap: 120,
  rules: {
    daily_visit: rule(2, "presence", true, 1),
    post: rule(5, "contributors", true, 3),
    comment: rule(2, "contributors", true),
    reaction_received: rule(1, "contributors", true),
    helpful_answer: rule(10, "contributors", true),
    event_host: rule(100, "contributors", false),
    event_register: rule(2, "learners", false),
    event_attend: rule(20, "learners", false),
    lesson_complete: { ...rule(5, "learners", false), enabled: false },
    course_complete: { ...rule(50, "learners", false), enabled: false },
    certificate: rule(100, "learners", false),
    invite_signup: rule(50, "referrers", false),
    invite_activated: rule(150, "referrers", false),
  },
  quality: {
    commentMinChars: 15,
    postMinChars: 20,
    ignoreOwnPostComments: true,
    distinctReactorsOnly: true,
    maxReactionPointsFromOneMemberPerDay: 3,
    reverseOnRemoval: true,
  },
  streak: {
    enabled: true,
    milestones: [
      { days: 3, points: 20 },
      { days: 7, points: 40 },
      { days: 14, points: 70 },
      { days: 30, points: 120 },
    ],
    repeatAfterLast: true,
  },
  activation: { minProfilePercent: 50, requireFirstPost: true, requireEmailVerified: true },
  attendance: { onlineJoinClick: true, inPersonSelfCheckIn: true, opensMinutesBefore: 15, closesMinutesAfter: 30 },
  levels: [
    { key: "newcomer", name: "Newcomer", minPoints: 0 },
    { key: "explorer", name: "Explorer", minPoints: 250 },
    { key: "contributor", name: "Contributor", minPoints: 1000 },
    { key: "builder", name: "Builder", minPoints: 2500 },
    { key: "leader", name: "Leader", minPoints: 5000 },
    { key: "champion", name: "Champion", minPoints: 10_000 },
  ],
  eligibility: {
    minAccountAgeDays: 7,
    requireEmailVerified: true,
    minProfilePercent: 50,
    excludeStaff: true,
    winnersMustBeVerified: true,
  },
  tiers: [
    {
      key: "T5",
      name: "Award zone",
      fromRank: 1,
      toRank: 5,
      badgeLabel: "Podium",
      badgePermanent: false,
      badgeDays: 30,
      rewards: [
        "Rank 1: Member of the Month and a gold frame for 30 days",
        "Podium badge for the Top 3",
        "A seat in a live course of your choice or a certificate voucher",
        "The fastest certificate path",
      ],
    },
    {
      key: "T4",
      name: "Finalist",
      fromRank: 6,
      toRank: 10,
      badgeLabel: "Top 10",
      badgePermanent: true,
      badgeDays: 30,
      rewards: [
        "Permanent Top 10 badge",
        "Highlighted in member search for 30 days",
        "Live-course seat",
        "Exam-simulator coupon",
        "Eligibility for OSHA 30 and IOSH paths",
      ],
    },
    {
      key: "T3",
      name: "Qualifier",
      fromRank: 11,
      toRank: 20,
      badgeLabel: "Top 20",
      badgePermanent: true,
      badgeDays: 30,
      rewards: ["Permanent Top 20 badge", "Seat in a Charter Center local course", "50% voucher on one paid certificate"],
    },
    {
      key: "T2",
      name: "Contender",
      fromRank: 21,
      toRank: 50,
      badgeLabel: "Rising Star",
      badgePermanent: false,
      badgeDays: 30,
      rewards: ["Rising Star badge", "Entry into the monthly draw"],
    },
    {
      key: "T1",
      name: "Rising",
      fromRank: 51,
      toRank: 100,
      badgeLabel: "Rising Star",
      badgePermanent: false,
      badgeDays: 30,
      rewards: ["Rising Star badge", "Monthly draw for 5 free course seats"],
    },
  ],
  topVoice: { enabled: true, board: "contributors", chapterTopVoice: true, badgeDays: 30 },
  honours: {
    goldFrameDays: 30,
    goldRingMonths: 2,
    goldRingMinTier: "T3",
    searchHighlightDays: 30,
    searchHighlightMinTier: "T4",
  },
  schedule: {
    weekStartsOn: 1,
    homeWeeklyTopN: 10,
    reviewWorkingDays: 2,
    autoPublish: false,
    fridayThanks: true,
    fridayThanksTopN: 10,
  },
  fairPlay: { reviewTopN: 20, spikeMultiplier: 3, appealsEnabled: true, appealWindowDays: 30 },
  chapterCup: { enabled: true, minActiveMembers: 5, activeMinPoints: 1 },
  ambassadorInvite: { enabled: true, levelKey: "champion", activatedInvitees: 25 },
  verifiedFastTrack: { enabled: true, topN: 10 },
  homeChapter: { required: true, changeCooldownDays: 30 },
};

/** Tier order, best first (T5 is the Award zone). */
export const TIER_ORDER: TierKey[] = ["T5", "T4", "T3", "T2", "T1"];

/* ------------------------------------------------------------------ statuses */

export const StatusAwardKind = z.enum([
  "top_voice",
  "chapter_top_voice",
  "member_of_month",
  "podium",
  "tier_badge",
  "gold_frame",
  "gold_ring",
  "search_highlight",
  "chapter_cup",
]);
export type StatusAwardKind = z.infer<typeof StatusAwardKind>;

export const StatusAwardView = z.object({
  id: z.string().uuid(),
  kind: StatusAwardKind,
  /** "Top Voice", "Top 10", "Podium" … */
  label: z.string(),
  /** "2027-03" for monthly awards. */
  periodKey: z.string().nullable(),
  /** Chapter-scoped awards (Chapter Top Voice, Chapter Cup). */
  chapter: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }).nullable(),
  startsAt: z.string(),
  /** null = permanent (a stamp such as "Top Voice · Mar 2027"). */
  endsAt: z.string().nullable(),
  active: z.boolean(),
});
export type StatusAwardView = z.infer<typeof StatusAwardView>;

/** Avatar decorations shown wherever a member's photo is (MemberRef.honours). */
export const MemberHonours = z.object({
  goldFrame: z.boolean(),
  goldRing: z.boolean(),
});
export type MemberHonours = z.infer<typeof MemberHonours>;

/* ------------------------------------------------------------------ member API */

export const LevelProgress = z.object({
  current: Level,
  next: Level.nullable(),
  /** Points still needed for the next level (0 at the top). */
  toNext: z.number().int(),
});
export type LevelProgress = z.infer<typeof LevelProgress>;

export const RankSummary = z.object({
  board: LeaderboardBoard,
  period: LeaderboardPeriod,
  scope: LeaderboardScope,
  points: z.number().int(),
  /** null when the member doesn't rank (not eligible, or no points yet). */
  rank: z.number().int().nullable(),
  /** "45 points to Top 10": points to reach rank 10 (0 when inside). null when nobody ranks yet. */
  gapToTop10: z.number().int().nullable(),
  /** Points to pass the member ranked just above (null at rank 1). */
  gapToNext: z.number().int().nullable(),
  tier: TierKey.nullable(),
});
export type RankSummary = z.infer<typeof RankSummary>;

/** GET /competition/me */
export const CompetitionMe = z.object({
  enabled: z.boolean(),
  seasonName: z.string(),
  totalPoints: z.number().int(),
  level: LevelProgress,
  streak: z.object({ current: z.number().int(), longest: z.number().int(), nextMilestone: StreakMilestone.nullable() }),
  today: z.object({ cappedPoints: z.number().int(), dailyCap: z.number().int() }),
  /** This month, overall, in each scope; plus this week Africa. */
  ranks: z.array(RankSummary),
  /** Why the member isn't on the boards yet (empty when eligible). */
  eligibility: z.array(z.object({ key: z.string(), label: z.string(), done: z.boolean() })),
  homeChapter: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }).nullable(),
  homeChapterRequired: z.boolean(),
  statuses: z.array(StatusAwardView),
  honours: MemberHonours,
});
export type CompetitionMe = z.infer<typeof CompetitionMe>;

export const LeaderboardQuery = z.object({
  board: LeaderboardBoard.default("overall"),
  period: LeaderboardPeriod.default("month"),
  scope: LeaderboardScope.default("africa"),
  /** Chapter id (scope=chapter) or country code (scope=country); defaults to the viewer's home chapter / country. */
  scopeId: z.string().optional(),
  /** A past week ("2027-W03") or month ("2027-03"); default the current one. */
  periodKey: z.string().regex(/^\d{4}-(W\d{2}|\d{2})$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type LeaderboardQuery = z.infer<typeof LeaderboardQuery>;

export const LeaderboardRow = z.object({
  rank: z.number().int(),
  member: MemberRef,
  points: z.number().int(),
  tier: TierKey.nullable(),
  level: z.object({ key: z.string(), name: z.string() }),
  chapter: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }).nullable(),
  isMe: z.boolean(),
});
export type LeaderboardRow = z.infer<typeof LeaderboardRow>;

export const Leaderboard = z.object({
  board: LeaderboardBoard,
  period: LeaderboardPeriod,
  periodKey: z.string().nullable(),
  scope: LeaderboardScope,
  scopeId: z.string().nullable(),
  scopeName: z.string(),
  /** Results come from a locked/published snapshot rather than live points. */
  final: z.boolean(),
  total: z.number().int(),
  rows: z.array(LeaderboardRow),
  /** The viewer's own row when it isn't on this page. */
  me: LeaderboardRow.nullable(),
  updatedAt: z.string(),
});
export type Leaderboard = z.infer<typeof Leaderboard>;

export const PointsEntryView = z.object({
  id: z.string().uuid(),
  action: PointsAction,
  board: PointsBoard,
  points: z.number().int(),
  /** Points the rule would have given; more than `points` when the daily cap cut it. */
  requested: z.number().int(),
  /** Human reason: "Comment on Amara's post", "7-day streak". */
  reason: z.string(),
  /** Where to open the thing that earned it. */
  href: z.string().nullable(),
  day: z.string(),
  createdAt: z.string(),
  /** This row takes back an earlier one. */
  reversal: z.boolean(),
  reversalReason: z.string().nullable(),
  /** Reversals: an appeal can be made (once, within the window). */
  canAppeal: z.boolean(),
  appeal: z.object({ status: z.enum(["pending", "upheld", "overturned"]), note: z.string().nullable() }).nullable(),
});
export type PointsEntryView = z.infer<typeof PointsEntryView>;

export const PointsHistoryQuery = z.object({
  board: PointsBoard.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type PointsHistoryQuery = z.infer<typeof PointsHistoryQuery>;

export const PointsHistory = z.object({ items: z.array(PointsEntryView), nextCursor: z.string().nullable() });
export type PointsHistory = z.infer<typeof PointsHistory>;

export const PointsAppealInput = z.object({ statement: z.string().trim().min(10).max(2000) });
export type PointsAppealInput = z.infer<typeof PointsAppealInput>;

/** GET /competition/rules — what members see on "How it works". */
export const CompetitionRulesView = z.object({
  enabled: z.boolean(),
  seasonName: z.string(),
  foundingSeasonEndsOn: z.string(),
  dailyCap: z.number().int(),
  actions: z.array(
    z.object({ action: PointsAction, label: z.string(), points: z.number().int(), board: PointsBoard, capped: z.boolean(), maxPerDay: z.number().int().nullable() }),
  ),
  streak: z.array(StreakMilestone),
  levels: z.array(Level),
  tiers: z.array(Tier),
  eligibility: CompetitionSettings.shape.eligibility,
});
export type CompetitionRulesView = z.infer<typeof CompetitionRulesView>;

/** GET /competition/results?periodKey= — published monthly results. */
export const MonthlyResults = z.object({
  periodKey: z.string(),
  publishedAt: z.string(),
  topVoice: MemberRef.nullable(),
  overall: z.array(LeaderboardRow),
  chapterCup: z.array(
    z.object({ rank: z.number().int(), chapter: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }), avgPoints: z.number(), activeMembers: z.number().int() }),
  ),
});
export type MonthlyResults = z.infer<typeof MonthlyResults>;

/** GET /competition/weekly-top — last week's Top N for the home page. */
export const WeeklyTop = z.object({ periodKey: z.string().nullable(), rows: z.array(LeaderboardRow) });
export type WeeklyTop = z.infer<typeof WeeklyTop>;

export const HomeChapterInput = z.object({ chapterId: z.string().uuid() });
export type HomeChapterInput = z.infer<typeof HomeChapterInput>;

export const HomeChapterRef = z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() });
export type HomeChapterRef = z.infer<typeof HomeChapterRef>;

/** GET /me/home-chapter, PUT /me/home-chapter, PUT /admin/competition/members/:userId/home-chapter */
export const MyHomeChapter = z.object({
  homeChapter: HomeChapterRef.nullable(),
  /** The member must choose one (settings.homeChapter.required) and hasn't yet. */
  required: z.boolean(),
  /** When the member may change it again (changeCooldownDays); null = now. */
  canChangeAt: z.string().nullable(),
});
export type MyHomeChapter = z.infer<typeof MyHomeChapter>;

/** POST /events/:id/check-in */
export const EventCheckInResult = z.object({ attended: z.boolean(), attendedAt: z.string().nullable(), points: z.number().int() });
export type EventCheckInResult = z.infer<typeof EventCheckInResult>;

/* ------------------------------------------------------------------ admin API */

export const PeriodStatus = z.enum(["open", "in_review", "published"]);
export type PeriodStatus = z.infer<typeof PeriodStatus>;

export const AdminPeriodRow = z.object({
  id: z.string().uuid(),
  kind: z.enum(["week", "month"]),
  periodKey: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  status: PeriodStatus,
  lockedAt: z.string().nullable(),
  /** Earliest moment results can be published (lock + review working days). */
  reviewUntil: z.string().nullable(),
  publishedAt: z.string().nullable(),
  openFlags: z.number().int(),
  participants: z.number().int(),
});
export type AdminPeriodRow = z.infer<typeof AdminPeriodRow>;

export const FairPlayFlagView = z.object({
  id: z.string().uuid(),
  member: MemberRef,
  kind: z.enum(["spike", "manual", "unverified_winner", "duplicate"]),
  detail: z.string(),
  status: z.enum(["open", "cleared", "actioned"]),
  note: z.string().nullable(),
  decidedAt: z.string().nullable(),
});
export type FairPlayFlagView = z.infer<typeof FairPlayFlagView>;

export const AdminPeriodDetail = AdminPeriodRow.extend({
  /** Locked month results per board (Africa scope), top fairPlay.reviewTopN. */
  boards: z.array(z.object({ board: LeaderboardBoard, rows: z.array(LeaderboardRow) })),
  topVoice: MemberRef.nullable(),
  chapterTopVoices: z.array(z.object({ chapter: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }), member: MemberRef, points: z.number().int() })),
  chapterCup: MonthlyResults.shape.chapterCup,
  flags: z.array(FairPlayFlagView),
});
export type AdminPeriodDetail = z.infer<typeof AdminPeriodDetail>;

export const FlagDecisionInput = z.object({
  status: z.enum(["cleared", "actioned"]),
  note: z.string().trim().max(1000).optional(),
  /** actioned: reverse the member's points in the period (all, or only from these actions). */
  reverseActions: z.array(PointsAction).optional(),
});
export type FlagDecisionInput = z.infer<typeof FlagDecisionInput>;

export const ManualFlagInput = z.object({ userId: z.string().uuid(), detail: z.string().trim().min(3).max(1000) });
export type ManualFlagInput = z.infer<typeof ManualFlagInput>;

export const PointsAdjustInput = z.object({
  userId: z.string().uuid(),
  points: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0, "Not zero"),
  board: PointsBoard,
  reason: z.string().trim().min(3).max(500),
});
export type PointsAdjustInput = z.infer<typeof PointsAdjustInput>;

export const ReverseEntryInput = z.object({ reason: z.string().trim().min(3).max(500) });
export type ReverseEntryInput = z.infer<typeof ReverseEntryInput>;

export const AdminPointsAppealRow = z.object({
  id: z.string().uuid(),
  member: MemberRef,
  entry: PointsEntryView,
  statement: z.string(),
  status: z.enum(["pending", "upheld", "overturned"]),
  note: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type AdminPointsAppealRow = z.infer<typeof AdminPointsAppealRow>;

export const PointsAppealDecisionInput = z.object({ status: z.enum(["upheld", "overturned"]), note: z.string().trim().max(1000).optional() });
export type PointsAppealDecisionInput = z.infer<typeof PointsAppealDecisionInput>;

export const GrantStatusInput = z.object({
  userId: z.string().uuid(),
  kind: StatusAwardKind,
  label: z.string().trim().min(1).max(60),
  periodKey: z.string().max(10).optional(),
  chapterId: z.string().uuid().optional(),
  /** Omit for permanent. */
  endsAt: z.string().datetime().optional(),
});
export type GrantStatusInput = z.infer<typeof GrantStatusInput>;

export const RevokeStatusInput = z.object({ reason: z.string().trim().min(3).max(500) });
export type RevokeStatusInput = z.infer<typeof RevokeStatusInput>;

export const AdminStatusRow = StatusAwardView.extend({ member: MemberRef, revokedAt: z.string().nullable(), revokeReason: z.string().nullable() });
export type AdminStatusRow = z.infer<typeof AdminStatusRow>;

/** GET /admin/competition/overview */
export const CompetitionOverview = z.object({
  enabled: z.boolean(),
  month: z.object({ periodKey: z.string(), participants: z.number().int(), points: z.number().int() }),
  week: z.object({ periodKey: z.string(), participants: z.number().int(), points: z.number().int() }),
  pointsByAction: z.array(z.object({ action: PointsAction, points: z.number().int(), entries: z.number().int() })),
  pendingAppeals: z.number().int(),
  openFlags: z.number().int(),
  periodsInReview: z.number().int(),
  membersWithoutHomeChapter: z.number().int(),
  topNow: z.array(LeaderboardRow),
});
export type CompetitionOverview = z.infer<typeof CompetitionOverview>;

export const AdminMemberPoints = z.object({
  member: MemberRef,
  totalPoints: z.number().int(),
  level: LevelProgress,
  streak: z.object({ current: z.number().int(), longest: z.number().int() }),
  homeChapter: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }).nullable(),
  statuses: z.array(StatusAwardView),
  history: PointsHistory,
});
export type AdminMemberPoints = z.infer<typeof AdminMemberPoints>;

/* ------------------------------------------------------------------ admin API: inputs and queries */

/** GET /admin/competition/periods?kind= */
export const AdminPeriodsQuery = z.object({ kind: z.enum(["week", "month"]).optional() });
export type AdminPeriodsQuery = z.infer<typeof AdminPeriodsQuery>;

/** POST /admin/competition/periods/lock — lock a finished week or month now. */
export const LockPeriodInput = z.object({
  kind: z.enum(["week", "month"]),
  periodKey: z.string().regex(/^\d{4}-(W\d{2}|\d{2})$/, "Use a week such as 2027-W03 or a month such as 2027-03"),
});
export type LockPeriodInput = z.infer<typeof LockPeriodInput>;

/** POST /admin/competition/periods/:id/publish — force publishes while fair-play flags are still open. */
export const PublishPeriodInput = z.object({ force: z.boolean().default(false) });
export type PublishPeriodInput = z.infer<typeof PublishPeriodInput>;

/** GET /admin/competition/appeals?status= */
export const AdminPointsAppealsQuery = z.object({ status: z.enum(["pending", "upheld", "overturned"]).optional() });
export type AdminPointsAppealsQuery = z.infer<typeof AdminPointsAppealsQuery>;

/** GET /admin/competition/statuses?kind=&active=&userId= */
export const AdminStatusesQuery = z.object({
  kind: StatusAwardKind.optional(),
  active: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  userId: z.string().uuid().optional(),
});
export type AdminStatusesQuery = z.infer<typeof AdminStatusesQuery>;

/** GET /admin/competition/members/:idOrHandle?cursor= */
export const AdminMemberPointsQuery = z.object({ cursor: z.string().optional(), board: PointsBoard.optional() });
export type AdminMemberPointsQuery = z.infer<typeof AdminMemberPointsQuery>;

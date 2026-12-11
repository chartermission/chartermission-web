import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import {
  LeaderboardQuery,
  PointsAppealInput,
  PointsHistoryQuery,
  RULED_ACTIONS,
  type CompetitionMe,
  type CompetitionRulesView,
  type Leaderboard,
  type MonthlyResults,
  type PointsAction,
  type PointsEntryView,
  type PointsHistory,
  type RankSummary,
  type StatusAwardView,
  type WeeklyTop,
} from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapters, competitionPeriods, memberProfiles, memberStats, users } from '../db/schema.js';
import { Access, Auth } from '../core/guards.js';
import type { AuthContext } from '../core/auth-context.js';
import { ZBody, ZQuery } from '../common/validation.js';
import { Errors } from '../common/errors.js';
import { MembersService } from '../core/members.service.js';
import { RelationsService } from '../core/relations.service.js';
import { uuidOr404 } from '../moderation/util.js';
import { PointsService, levelFor, nextStreakMilestone } from './points.service.js';
import { LeaderboardService } from './leaderboard.service.js';
import { StatusesService } from './statuses.service.js';
import { PointsHistoryService } from './history.service.js';

/** Plain-English names for what earns points ("How it works", history filters). */
export const ACTION_LABELS: Record<PointsAction, string> = {
  daily_visit: 'Visit Charter Mission (once a day)',
  post: 'Share a post',
  comment: 'Comment on someone else’s post',
  reaction_received: 'A member reacts to your post',
  helpful_answer: 'Your answer is marked helpful',
  event_host: 'Host an event',
  event_register: 'Register for an event',
  event_attend: 'Attend an event',
  lesson_complete: 'Complete a lesson',
  course_complete: 'Complete a course',
  certificate: 'Earn a certificate',
  invite_signup: 'Someone joins with your invitation',
  invite_activated: 'Someone you invited becomes active',
  streak_bonus: 'Visit streak bonus',
  manual_adjustment: 'Adjustment by the Charter Mission team',
};

/** Member API for statuses and competition (CM-MP-002). */
@Controller('competition')
export class CompetitionController {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly points: PointsService,
    private readonly boards: LeaderboardService,
    private readonly statuses: StatusesService,
    private readonly history: PointsHistoryService,
    private readonly members: MembersService,
    private readonly relations: RelationsService,
  ) {}

  /** Totals, level, streak, ranks (this month in Africa / home chapter / country, this week in Africa) and what's missing to rank. */
  @Get('me')
  @Access('member')
  async me(@Auth() ctx: AuthContext): Promise<CompetitionMe> {
    const userId = ctx.user.id;
    const cfg = await this.boards.config();
    const [[stats], [home]] = await Promise.all([
      this.db.select().from(memberStats).where(eq(memberStats.userId, userId)).limit(1),
      this.db
        .select({ chapterId: chapters.id, slug: chapters.slug, name: chapters.name, countryCode: memberProfiles.countryCode })
        .from(memberProfiles)
        .leftJoin(chapters, eq(chapters.id, memberProfiles.homeChapterId))
        .where(eq(memberProfiles.userId, userId))
        .limit(1),
    ]);
    const total = stats?.totalPoints ?? 0;
    const { current, next } = levelFor(cfg.levels, total);
    const chapterId = home?.chapterId ?? null;
    const countryCode = home?.countryCode ?? null;
    const [ranks, eligibility, statuses, honours, cappedPoints] = await Promise.all([
      Promise.all([
        this.boards.summary(cfg, userId, 'overall', 'month', 'africa', null),
        this.boards.summary(cfg, userId, 'overall', 'month', 'chapter', chapterId),
        this.boards.summary(cfg, userId, 'overall', 'month', 'country', countryCode),
        this.boards.summary(cfg, userId, 'overall', 'week', 'africa', null),
      ]) as Promise<RankSummary[]>,
      this.boards.eligibility(cfg, userId),
      this.statuses.statusesFor(userId),
      this.statuses.honoursOf(userId),
      this.points.cappedToday(userId),
    ]);
    return {
      enabled: cfg.enabled,
      seasonName: cfg.seasonName,
      totalPoints: total,
      level: { current, next, toNext: next ? Math.max(0, next.minPoints - total) : 0 },
      streak: { current: stats?.currentStreak ?? 0, longest: stats?.longestStreak ?? 0, nextMilestone: nextStreakMilestone(cfg, stats?.currentStreak ?? 0) },
      today: { cappedPoints, dailyCap: cfg.dailyCap },
      ranks,
      eligibility,
      homeChapter: home?.chapterId ? { id: home.chapterId, slug: home.slug!, name: home.name! } : null,
      homeChapterRequired: cfg.homeChapter.required,
      statuses,
      honours,
    };
  }

  /** A board: overall / contributors / referrers / learners × week / month / all × Africa / chapter / country. */
  @Get('leaderboard')
  @Access('member')
  leaderboard(@Auth() ctx: AuthContext, @ZQuery(LeaderboardQuery) q: LeaderboardQuery): Promise<Leaderboard> {
    return this.boards.board(q, ctx.user.id);
  }

  @Get('history')
  @Access('member')
  pointsHistory(@Auth() ctx: AuthContext, @ZQuery(PointsHistoryQuery) q: PointsHistoryQuery): Promise<PointsHistory> {
    return this.history.history(ctx.user.id, q);
  }

  /** Appeal a reversal (once, within fairPlay.appealWindowDays). */
  @Post('history/:entryId/appeal')
  @HttpCode(201)
  @Access('member')
  appeal(@Auth() ctx: AuthContext, @Param('entryId') entryId: string, @ZBody(PointsAppealInput) input: PointsAppealInput): Promise<PointsEntryView> {
    return this.history.appeal(ctx.user.id, uuidOr404(entryId, 'That entry'), input.statement);
  }

  /** "How it works": every rule in plain English. */
  @Get('rules')
  @Access('member')
  async rules(): Promise<CompetitionRulesView> {
    const cfg = await this.boards.config();
    return {
      enabled: cfg.enabled,
      seasonName: cfg.seasonName,
      foundingSeasonEndsOn: cfg.foundingSeasonEndsOn,
      dailyCap: cfg.dailyCap,
      actions: RULED_ACTIONS.filter((a) => cfg.rules[a].enabled).map((a) => ({
        action: a,
        label: ACTION_LABELS[a],
        points: cfg.rules[a].points,
        board: cfg.rules[a].board,
        capped: cfg.rules[a].capped,
        maxPerDay: cfg.rules[a].maxPerDay,
      })),
      streak: cfg.streak.enabled ? [...cfg.streak.milestones].sort((a, b) => a.days - b.days) : [],
      levels: [...cfg.levels].sort((a, b) => a.minPoints - b.minPoints),
      tiers: [...cfg.tiers].sort((a, b) => a.fromRank - b.fromRank),
      eligibility: cfg.eligibility,
    };
  }

  /** Last locked week's Top N, Africa overall (home page). */
  @Get('weekly-top')
  @Access('member')
  async weeklyTop(@Auth() ctx: AuthContext): Promise<WeeklyTop> {
    const cfg = await this.boards.config();
    if (!cfg.enabled || cfg.schedule.homeWeeklyTopN === 0) return { periodKey: null, rows: [] };
    const [week] = await this.db
      .select()
      .from(competitionPeriods)
      .where(and(eq(competitionPeriods.kind, 'week'), eq(competitionPeriods.status, 'published')))
      .orderBy(desc(competitionPeriods.startDay))
      .limit(1);
    if (!week) return { periodKey: null, rows: [] };
    const rows = (await this.boards.locked(week.id, 'overall', 'africa', null)).slice(0, cfg.schedule.homeWeeklyTopN);
    return { periodKey: week.periodKey, rows: await this.boards.rows(cfg, rows, ctx.user.id) };
  }

  /** Published monthly results (the latest by default). */
  @Get('results')
  @Access('member')
  async results(@Auth() ctx: AuthContext, @Query('periodKey') periodKey?: string): Promise<MonthlyResults> {
    const cfg = await this.boards.config();
    if (periodKey !== undefined && !/^\d{4}-\d{2}$/.test(periodKey)) throw Errors.validation({ periodKey: 'Use a month such as 2027-03' });
    const [period] = await this.db
      .select()
      .from(competitionPeriods)
      .where(
        and(
          eq(competitionPeriods.kind, 'month'),
          eq(competitionPeriods.status, 'published'),
          periodKey ? eq(competitionPeriods.periodKey, periodKey) : undefined,
        ),
      )
      .orderBy(desc(competitionPeriods.startDay))
      .limit(1);
    if (!period) throw Errors.notFound(periodKey ? 'Results for that month' : 'Published monthly results');
    const [overall, topVoice, chapterCup] = await Promise.all([
      this.boards.locked(period.id, 'overall', 'africa', null).then((rows) => this.boards.rows(cfg, rows.slice(0, 100), ctx.user.id)),
      this.boards.topVoiceOf(cfg, period.id, period.periodKey),
      this.boards.chapterCup(period.id),
    ]);
    return { periodKey: period.periodKey, publishedAt: (period.publishedAt ?? period.updatedAt).toISOString(), topVoice, overall, chapterCup };
  }

  /** Statuses on a member's profile. */
  @Get('members/:handle/statuses')
  @Access('member')
  async memberStatuses(@Auth() ctx: AuthContext, @Param('handle') handle: string): Promise<StatusAwardView[]> {
    const userId = (await this.members.idsForHandles([handle])).get(handle.toLowerCase());
    if (!userId) throw Errors.notFound('That member');
    const [u] = await this.db.select({ status: users.status }).from(users).where(eq(users.id, userId)).limit(1);
    if (!u || ['deleted', 'deletion_pending', 'deactivated'].includes(u.status)) throw Errors.notFound('That member');
    if (userId !== ctx.user.id && (await this.relations.isBlockedEitherWay(ctx.user.id, userId))) throw Errors.notFound('That member');
    return this.statuses.statusesFor(userId);
  }
}

import { teamSql } from './team.js';
import { Controller, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  AdminMemberPointsQuery,
  AdminPeriodsQuery,
  AdminPointsAppealsQuery,
  AdminStatusesQuery,
  COMPETITION_DEFAULTS,
  CompetitionSettings,
  FlagDecisionInput,
  GrantStatusInput,
  LeaderboardBoard,
  LeaderboardQuery,
  LockPeriodInput,
  ManualFlagInput,
  PointsAdjustInput,
  PointsAppealDecisionInput,
  PublishPeriodInput,
  ReverseEntryInput,
  RevokeStatusInput,
  type AdminMemberPoints,
  type AdminPeriodDetail,
  type AdminPeriodRow,
  type AdminPointsAppealRow,
  type AdminStatusRow,
  type CompetitionOverview,
  type FairPlayFlagView,
  type Leaderboard,
  type PointsAction,
  type PointsEntryView,
  type StatusAwardView,
} from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapters, competitionPeriods, competitionResults, fairPlayFlags, memberProfiles, memberStats, pointEntries, statusAwards, users } from '../db/schema.js';
import { Access, Auth } from '../core/guards.js';
import { clientIp, type AppRequest, type AuthContext } from '../core/auth-context.js';
import { ZBody, ZQuery } from '../common/validation.js';
import { Errors } from '../common/errors.js';
import { MembersService } from '../core/members.service.js';
import { AuditService } from '../infra/audit.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { isUuid, uuidOr404 } from '../moderation/util.js';
import { PointsService, levelFor } from './points.service.js';
import { LeaderboardService } from './leaderboard.service.js';
import { CycleService } from './cycle.service.js';
import { StatusesService } from './statuses.service.js';
import { PointsHistoryService } from './history.service.js';
import { currentRange } from './periods.js';

type PeriodRow = typeof competitionPeriods.$inferSelect;
type FlagRow = typeof fairPlayFlags.$inferSelect;

/**
 * Admin console API for statuses and competition: the configurator, monthly review and publishing,
 * fair-play flags, points adjustments and reversals, appeals and statuses. Every change is audited.
 * (The home chapter override lives in HomeChapterController.)
 */
@Controller('admin/competition')
export class AdminCompetitionController {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly points: PointsService,
    private readonly boards: LeaderboardService,
    private readonly cycle: CycleService,
    private readonly statuses: StatusesService,
    private readonly history: PointsHistoryService,
    private readonly members: MembersService,
  ) {}

  private record(ctx: AuthContext, req: AppRequest, action: string, targetType: string, targetId: string, before?: unknown, after?: unknown) {
    return this.audit.record({ actorId: ctx.user.id, action, targetType, targetId, before, after, ip: clientIp(req) });
  }

  /* ------------------------------------------------------------------ configurator */

  @Get('settings')
  @Access('admin', 'competition.manage')
  getSettings(): Promise<CompetitionSettings> {
    return this.settings.get('competition');
  }

  /** Applies from now on: points already earned keep their value (rebuild stats after changing levels). */
  @Put('settings')
  @Access('admin', 'competition.manage')
  async putSettings(@Auth() ctx: AuthContext, @ZBody(CompetitionSettings) input: CompetitionSettings, @Req() req: AppRequest): Promise<CompetitionSettings> {
    try {
      new Intl.DateTimeFormat('en', { timeZone: input.timeZone });
    } catch {
      throw Errors.validation({ timeZone: 'Use a time zone such as Africa/Lagos or UTC' });
    }
    const before = await this.settings.get('competition');
    await this.settings.set('competition', input, ctx.user.id);
    this.boards.clearCache();
    await this.record(ctx, req, 'settings.competition.updated', 'setting', 'competition', before, input);
    return this.settings.get('competition');
  }

  @Post('settings/reset')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async resetSettings(@Auth() ctx: AuthContext, @Req() req: AppRequest): Promise<CompetitionSettings> {
    const before = await this.settings.get('competition');
    await this.settings.set('competition', COMPETITION_DEFAULTS, ctx.user.id);
    this.boards.clearCache();
    await this.record(ctx, req, 'settings.competition.reset', 'setting', 'competition', before, COMPETITION_DEFAULTS);
    return this.settings.get('competition');
  }

  /** Recompute every member's total and level from the ledger (after changing levels). */
  @Post('rebuild-stats')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async rebuildStats(@Auth() ctx: AuthContext, @Req() req: AppRequest): Promise<{ members: number }> {
    const members = await this.points.rebuildStats();
    await this.record(ctx, req, 'competition.stats_rebuilt', 'setting', 'competition', undefined, { members });
    return { members };
  }

  /* ------------------------------------------------------------------ overview and boards */

  @Get('overview')
  @Access('admin', 'competition.manage')
  async overview(@Auth() ctx: AuthContext): Promise<CompetitionOverview> {
    const cfg = await this.boards.config();
    const month = currentRange('month', cfg);
    const week = currentRange('week', cfg);
    const totals = async (start: string, end: string) => {
      const r = await this.db.execute<{ participants: number; points: number }>(sql`
        select count(distinct user_id)::int as participants, coalesce(sum(points), 0)::int as points
        from point_entries where day between ${start}::date and ${end}::date`);
      return { participants: Number(r.rows[0]?.participants ?? 0), points: Number(r.rows[0]?.points ?? 0) };
    };
    const [m, w, byAction, pendingAppeals, flags, inReview, noHome, top] = await Promise.all([
      totals(month.start!, month.end!),
      totals(week.start!, week.end!),
      this.db.execute<{ action: string; points: number; entries: number }>(sql`
        select action, coalesce(sum(points), 0)::int as points, count(*)::int as entries
        from point_entries where day between ${month.start}::date and ${month.end}::date
        group by action order by 2 desc`),
      this.history.pendingAppeals(),
      this.db.select({ n: sql<number>`count(*)::int` }).from(fairPlayFlags).where(eq(fairPlayFlags.status, 'open')),
      this.db.select({ n: sql<number>`count(*)::int` }).from(competitionPeriods).where(eq(competitionPeriods.status, 'in_review')),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
        .innerJoin(memberProfiles, eq(memberProfiles.userId, users.id))
        .where(and(eq(users.status, 'active'), sql`not ${teamSql('users')}`, eq(users.isOfficial, false), isNull(memberProfiles.homeChapterId))),
      this.boards.live('overall', month, 'africa', null).then((rows) => this.boards.rows(cfg, rows.slice(0, 10), ctx.user.id)),
    ]);
    return {
      enabled: cfg.enabled,
      month: { periodKey: month.key!, ...m },
      week: { periodKey: week.key!, ...w },
      pointsByAction: byAction.rows.map((r) => ({ action: r.action as PointsAction, points: Number(r.points), entries: Number(r.entries) })),
      pendingAppeals,
      openFlags: flags[0]?.n ?? 0,
      periodsInReview: inReview[0]?.n ?? 0,
      membersWithoutHomeChapter: noHome[0]?.n ?? 0,
      topNow: top,
    };
  }

  /** Any board and scope (scopeId required for chapter / country). Staff never rank. */
  @Get('leaderboard')
  @Access('admin', 'competition.manage')
  leaderboard(@Auth() ctx: AuthContext, @ZQuery(LeaderboardQuery) q: LeaderboardQuery): Promise<Leaderboard> {
    if (q.scope !== 'africa' && !q.scopeId) throw Errors.validation({ scopeId: q.scope === 'chapter' ? 'Choose a chapter' : 'Choose a country' });
    return this.boards.board(q, ctx.user.id);
  }

  /* ------------------------------------------------------------------ periods and review */

  private async periodRows(periods: PeriodRow[]): Promise<AdminPeriodRow[]> {
    if (!periods.length) return [];
    const counts = await this.db
      .select({ periodId: fairPlayFlags.periodId, n: sql<number>`count(*)::int` })
      .from(fairPlayFlags)
      .where(and(inArray(fairPlayFlags.periodId, periods.map((p) => p.id)), eq(fairPlayFlags.status, 'open')))
      .groupBy(fairPlayFlags.periodId);
    const open = new Map(counts.map((c) => [c.periodId, c.n]));
    return periods.map((p) => ({
      id: p.id,
      kind: p.kind as 'week' | 'month',
      periodKey: p.periodKey,
      startsAt: p.startDay,
      endsAt: p.endDay,
      status: p.status as 'in_review' | 'published',
      lockedAt: p.lockedAt?.toISOString() ?? null,
      reviewUntil: p.reviewUntil?.toISOString() ?? null,
      publishedAt: p.publishedAt?.toISOString() ?? null,
      openFlags: open.get(p.id) ?? 0,
      participants: p.participants,
    }));
  }

  @Get('periods')
  @Access('admin', 'competition.manage')
  async periods(@ZQuery(AdminPeriodsQuery) q: AdminPeriodsQuery): Promise<AdminPeriodRow[]> {
    const rows = await this.db
      .select()
      .from(competitionPeriods)
      .where(q.kind ? eq(competitionPeriods.kind, q.kind) : undefined)
      .orderBy(desc(competitionPeriods.startDay), competitionPeriods.kind)
      .limit(120);
    return this.periodRows(rows);
  }

  private async periodOr404(id: string): Promise<PeriodRow> {
    const [p] = await this.db.select().from(competitionPeriods).where(eq(competitionPeriods.id, uuidOr404(id, 'That period'))).limit(1);
    if (!p) throw Errors.notFound('That period');
    return p;
  }

  private async flagViews(rows: FlagRow[]): Promise<FairPlayFlagView[]> {
    const refs = await this.members.refs(rows.map((r) => r.userId));
    return rows.flatMap((f) => {
      const member = refs.get(f.userId);
      if (!member) return [];
      return [
        {
          id: f.id,
          member,
          kind: f.kind as FairPlayFlagView['kind'],
          detail: f.detail,
          status: f.status as FairPlayFlagView['status'],
          note: f.note,
          decidedAt: f.decidedAt?.toISOString() ?? null,
        },
      ];
    });
  }

  @Get('periods/:id')
  @Access('admin', 'competition.manage')
  async period(@Auth() ctx: AuthContext, @Param('id') id: string): Promise<AdminPeriodDetail> {
    const p = await this.periodOr404(id);
    const cfg = await this.boards.config();
    const n = cfg.fairPlay.reviewTopN;
    const [[row], boards, flags, chapterCup, topVoice, chapterTop] = await Promise.all([
      this.periodRows([p]),
      Promise.all(
        LeaderboardBoard.options.map(async (board) => ({
          board,
          rows: await this.boards.rows(cfg, (await this.boards.locked(p.id, board, 'africa', null)).slice(0, n), ctx.user.id),
        })),
      ),
      this.db.select().from(fairPlayFlags).where(eq(fairPlayFlags.periodId, p.id)).orderBy(fairPlayFlags.status, desc(fairPlayFlags.createdAt)),
      this.boards.chapterCup(p.id),
      p.kind === 'month' ? this.boards.topVoiceOf(cfg, p.id, p.periodKey) : Promise.resolve(null),
      p.kind === 'month' && cfg.topVoice.chapterTopVoice
        ? this.db
            .select({ chapterId: competitionResults.scopeId, userId: competitionResults.userId, points: competitionResults.points })
            .from(competitionResults)
            .where(
              and(
                eq(competitionResults.periodId, p.id),
                eq(competitionResults.board, cfg.topVoice.board),
                eq(competitionResults.scope, 'chapter'),
                eq(competitionResults.rank, 1),
              ),
            )
        : Promise.resolve([] as { chapterId: string; userId: string; points: number }[]),
    ]);
    const [chapterRefs, memberRefs] = await Promise.all([this.boards.chapterRefs(chapterTop.map((c) => c.chapterId)), this.members.refs(chapterTop.map((c) => c.userId))]);
    return {
      ...row!,
      boards,
      topVoice,
      chapterTopVoices: chapterTop.flatMap((c) => {
        const chapter = chapterRefs.get(c.chapterId);
        const member = memberRefs.get(c.userId);
        return chapter && member ? [{ chapter, member, points: c.points }] : [];
      }),
      chapterCup,
      flags: await this.flagViews(flags),
    };
  }

  /** Lock a finished week or month now (the cycle does it on its own; this is for testing and catching up). */
  @Post('periods/lock')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async lock(@Auth() ctx: AuthContext, @ZBody(LockPeriodInput) input: LockPeriodInput, @Req() req: AppRequest): Promise<AdminPeriodRow> {
    const p = await this.cycle.lock(input.kind, input.periodKey);
    await this.record(ctx, req, 'competition.period_locked', 'competition_period', p.id, undefined, { kind: p.kind, periodKey: p.periodKey, status: p.status });
    return (await this.periodRows([p]))[0]!;
  }

  @Post('periods/:id/publish')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async publish(@Auth() ctx: AuthContext, @Param('id') id: string, @ZBody(PublishPeriodInput) input: PublishPeriodInput, @Req() req: AppRequest): Promise<AdminPeriodRow> {
    const before = await this.periodOr404(id);
    const p = await this.cycle.publish(before.id, ctx.user.id, { force: input.force });
    if (before.status !== 'published')
      await this.record(ctx, req, 'competition.period_published', 'competition_period', p.id, { status: before.status }, { status: p.status, force: input.force });
    return (await this.periodRows([p]))[0]!;
  }

  @Post('periods/:id/flags')
  @HttpCode(201)
  @Access('admin', 'competition.manage')
  async addFlag(@Auth() ctx: AuthContext, @Param('id') id: string, @ZBody(ManualFlagInput) input: ManualFlagInput, @Req() req: AppRequest): Promise<FairPlayFlagView> {
    const p = await this.periodOr404(id);
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
    if (!u) throw Errors.notFound('That member');
    const [flag] = await this.db.insert(fairPlayFlags).values({ periodId: p.id, userId: input.userId, kind: 'manual', detail: input.detail }).returning();
    await this.record(ctx, req, 'competition.flag_added', 'fair_play_flag', flag!.id, undefined, { periodId: p.id, userId: input.userId, detail: input.detail });
    return (await this.flagViews([flag!]))[0]!;
  }

  /**
   * Clear or action a flag. Actioned reverses the member's points earned in the period (all, or only
   * the listed actions), then recomputes the period's results while it is still in review.
   */
  @Post('flags/:id/decide')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async decideFlag(@Auth() ctx: AuthContext, @Param('id') id: string, @ZBody(FlagDecisionInput) input: FlagDecisionInput, @Req() req: AppRequest): Promise<FairPlayFlagView> {
    const [flag] = await this.db.select().from(fairPlayFlags).where(eq(fairPlayFlags.id, uuidOr404(id, 'That flag'))).limit(1);
    if (!flag) throw Errors.notFound('That flag');
    if (flag.status !== 'open') throw Errors.conflict('This flag was already decided');
    const [period] = await this.db.select().from(competitionPeriods).where(eq(competitionPeriods.id, flag.periodId)).limit(1);
    let removed = 0;
    if (input.status === 'actioned' && period) {
      const reason = input.note?.trim() || 'Removed after a fair-play review';
      const window = { userId: flag.userId, fromDay: period.startDay, toDay: period.endDay };
      if (input.reverseActions === undefined) removed = await this.points.reverse(window, reason, ctx.user.id);
      else for (const action of new Set(input.reverseActions)) removed += await this.points.reverse({ ...window, action }, reason, ctx.user.id);
    }
    const [row] = await this.db
      .update(fairPlayFlags)
      .set({ status: input.status, note: input.note ?? null, decidedBy: ctx.user.id, decidedAt: new Date() })
      .where(and(eq(fairPlayFlags.id, flag.id), eq(fairPlayFlags.status, 'open')))
      .returning();
    if (!row) throw Errors.conflict('This flag was already decided');
    if (removed && period && period.status !== 'published') await this.cycle.recompute(period.id);
    this.boards.clearCache();
    await this.record(ctx, req, 'competition.flag_decided', 'fair_play_flag', flag.id, { status: 'open' }, { status: input.status, note: input.note ?? null, reverseActions: input.reverseActions ?? null, removed });
    return (await this.flagViews([row]))[0]!;
  }

  /* ------------------------------------------------------------------ members' points */

  private async memberIdOr404(idOrHandle: string): Promise<string> {
    if (isUuid(idOrHandle)) {
      const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, idOrHandle.toLowerCase())).limit(1);
      if (u) return u.id;
    }
    const id = (await this.members.idsForHandles([idOrHandle.replace(/^@/, '')])).get(idOrHandle.replace(/^@/, '').toLowerCase());
    if (!id) throw Errors.notFound('That member');
    return id;
  }

  @Get('members/:idOrHandle')
  @Access('admin', 'competition.manage')
  async member(@Param('idOrHandle') idOrHandle: string, @ZQuery(AdminMemberPointsQuery) q: AdminMemberPointsQuery): Promise<AdminMemberPoints> {
    const userId = await this.memberIdOr404(idOrHandle);
    const cfg = await this.boards.config();
    const [member, [stats], [home], statuses, history] = await Promise.all([
      this.members.ref(userId),
      this.db.select().from(memberStats).where(eq(memberStats.userId, userId)).limit(1),
      this.db
        .select({ id: chapters.id, slug: chapters.slug, name: chapters.name })
        .from(memberProfiles)
        .innerJoin(chapters, eq(chapters.id, memberProfiles.homeChapterId))
        .where(eq(memberProfiles.userId, userId))
        .limit(1),
      this.statuses.statusesFor(userId),
      this.history.history(userId, { cursor: q.cursor, board: q.board, limit: 50 }),
    ]);
    if (!member) throw Errors.notFound('That member');
    const total = stats?.totalPoints ?? 0;
    const { current, next } = levelFor(cfg.levels, total);
    return {
      member,
      totalPoints: total,
      level: { current, next, toNext: next ? Math.max(0, next.minPoints - total) : 0 },
      streak: { current: stats?.currentStreak ?? 0, longest: stats?.longestStreak ?? 0 },
      homeChapter: home ?? null,
      statuses,
      history,
    };
  }

  /** Add or remove points by hand, with a reason the member sees in their history. */
  @Post('adjust')
  @HttpCode(201)
  @Access('admin', 'competition.manage')
  async adjust(@Auth() ctx: AuthContext, @ZBody(PointsAdjustInput) input: PointsAdjustInput, @Req() req: AppRequest): Promise<PointsEntryView> {
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
    if (!u) throw Errors.notFound('That member');
    const entryId = await this.points.adjust(input.userId, input.points, input.board, input.reason, ctx.user.id);
    this.boards.clearCache();
    await this.record(ctx, req, 'competition.points_adjusted', 'user', input.userId, undefined, { entryId, points: input.points, board: input.board, reason: input.reason });
    const [entry] = await this.db.select().from(pointEntries).where(eq(pointEntries.id, entryId)).limit(1);
    return (await this.history.views([entry!]))[0]!;
  }

  /** Take back one ledger entry; returns the reversal row (which the member can appeal). */
  @Post('entries/:id/reverse')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async reverseEntry(@Auth() ctx: AuthContext, @Param('id') id: string, @ZBody(ReverseEntryInput) input: ReverseEntryInput, @Req() req: AppRequest): Promise<PointsEntryView> {
    const [entry] = await this.db.select().from(pointEntries).where(eq(pointEntries.id, uuidOr404(id, 'That entry'))).limit(1);
    if (!entry) throw Errors.notFound('That entry');
    if (entry.reversalOf || entry.reversedAt) throw Errors.conflict('This entry was already reversed or is a reversal');
    if (entry.points === 0) throw Errors.badRequest('This entry gave no points');
    const removed = await this.points.reverse({ entryId: entry.id }, input.reason, ctx.user.id);
    this.boards.clearCache();
    await this.record(ctx, req, 'competition.points_reversed', 'point_entry', entry.id, { points: entry.points }, { removed, reason: input.reason, userId: entry.userId });
    const [rev] = await this.db
      .select()
      .from(pointEntries)
      .where(and(eq(pointEntries.userId, entry.userId), eq(pointEntries.reversalOf, entry.id)))
      .limit(1);
    return (await this.history.views([rev ?? entry]))[0]!;
  }

  /* ------------------------------------------------------------------ appeals */

  @Get('appeals')
  @Access('admin', 'competition.manage')
  appeals(@ZQuery(AdminPointsAppealsQuery) q: AdminPointsAppealsQuery): Promise<AdminPointsAppealRow[]> {
    return this.history.adminAppeals(q.status);
  }

  @Post('appeals/:id/decide')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async decideAppeal(@Auth() ctx: AuthContext, @Param('id') id: string, @ZBody(PointsAppealDecisionInput) input: PointsAppealDecisionInput, @Req() req: AppRequest): Promise<AdminPointsAppealRow> {
    const row = await this.history.decide(uuidOr404(id, 'That appeal'), input, ctx.user.id);
    this.boards.clearCache();
    await this.record(ctx, req, 'competition.appeal_decided', 'point_appeal', row.id, { status: 'pending' }, { status: input.status, note: input.note ?? null });
    const rows = await this.history.adminAppeals(input.status);
    return rows.find((r) => r.id === row.id)!;
  }

  /* ------------------------------------------------------------------ statuses */

  @Get('statuses')
  @Access('admin', 'competition.manage')
  statusList(@ZQuery(AdminStatusesQuery) q: AdminStatusesQuery): Promise<AdminStatusRow[]> {
    return this.statuses.adminList(q);
  }

  @Post('statuses')
  @HttpCode(201)
  @Access('admin', 'competition.manage')
  async grant(@Auth() ctx: AuthContext, @ZBody(GrantStatusInput) input: GrantStatusInput, @Req() req: AppRequest): Promise<AdminStatusRow> {
    const row = await this.statuses.grantByAdmin(input, ctx.user.id);
    await this.record(ctx, req, 'competition.status_granted', 'status_award', row.id, undefined, input);
    return this.statusRow(row.id);
  }

  @Post('statuses/:id/revoke')
  @HttpCode(200)
  @Access('admin', 'competition.manage')
  async revoke(@Auth() ctx: AuthContext, @Param('id') id: string, @ZBody(RevokeStatusInput) input: RevokeStatusInput, @Req() req: AppRequest): Promise<AdminStatusRow> {
    const row = await this.statuses.revoke(uuidOr404(id, 'That status'), input.reason, ctx.user.id);
    await this.record(ctx, req, 'competition.status_revoked', 'status_award', row.id, { kind: row.kind, label: row.label, userId: row.userId }, { reason: input.reason });
    return this.statusRow(row.id);
  }

  private async statusRow(id: string): Promise<AdminStatusRow> {
    const [row] = await this.db.select().from(statusAwards).where(eq(statusAwards.id, id)).limit(1);
    const [view] = (await this.statuses.views([row!])) as [StatusAwardView];
    const member = (await this.members.ref(row!.userId))!;
    return { ...view, member, revokedAt: row!.revokedAt?.toISOString() ?? null, revokeReason: row!.revokeReason };
  }
}

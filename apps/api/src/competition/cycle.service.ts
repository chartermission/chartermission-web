import { teamSql } from './team.js';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { LeaderboardBoard, type CompetitionSettings, type LeaderboardScope } from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapterCupResults, competitionPeriods, competitionResults, fairPlayFlags, postDrafts, users } from '../db/schema.js';
import { Errors } from '../common/errors.js';
import { NotifyService } from '../core/notify.service.js';
import { MembersService } from '../core/members.service.js';
import { QueueService } from '../infra/queue.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { addDays, competitionDay } from './points.service.js';
import { LeaderboardService, tierCaseSql } from './leaderboard.service.js';
import { StatusesService } from './statuses.service.js';
import { addWorkingDays, currentRange, isoWeekday, monthLabel, previousRanges, rangeForKey, type PeriodKind, type PeriodRange } from './periods.js';

export const COMPETITION_CYCLE_JOB = 'competition-cycle';
const EVERY_MS = 15 * 60_000;
/** Chapter and country boards keep this many rows per week (Africa keeps everyone). */
const WEEK_SCOPE_KEEP = 100;

type PeriodRow = typeof competitionPeriods.$inferSelect;
const SCOPES: LeaderboardScope[] = ['africa', 'chapter', 'country'];

/**
 * The weekly and monthly cycle (CM-MP-002 §cycle), checked every 15 minutes on the maintenance
 * queue. Every step is idempotent and safe on several API instances: a period is locked under a
 * transaction-scoped advisory lock on its key and exists once (competition_periods_key_uq), awards
 * are unique per period, and the Friday draft is looked up before it is written.
 *
 *  - Weekly: once a week has ended, lock it (results published at once), and invite unverified
 *    members of its Top N to get verified.
 *  - Friday: a held content-calendar draft thanking this week's Top N (the team edits and releases it).
 *  - Monthly: on the 1st lock last month (in review for schedule.reviewWorkingDays working days),
 *    raise fair-play flags and compute the Chapter Cup; publish by hand, or automatically after the
 *    review window when schedule.autoPublish and no flags are open.
 */
@Injectable()
export class CycleService implements OnModuleInit {
  private readonly logger = new Logger('CompetitionCycle');

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly queue: QueueService,
    private readonly boards: LeaderboardService,
    private readonly statuses: StatusesService,
    private readonly notify: NotifyService,
    private readonly members: MembersService,
  ) {}

  onModuleInit() {
    this.queue.process('maintenance', async (name) => {
      if (name === COMPETITION_CYCLE_JOB) await this.run();
    });
    this.queue.every('maintenance', COMPETITION_CYCLE_JOB, EVERY_MS).catch((err: unknown) => {
      this.logger.warn(`Could not schedule ${COMPETITION_CYCLE_JOB}: ${String(err)}`);
    });
  }

  config(): Promise<CompetitionSettings> {
    return this.settings.get('competition');
  }

  /** One pass of the cycle. Returns what it did (for tests and logs). */
  async run(now = new Date()): Promise<{ lockedWeek: string | null; lockedMonth: string | null; fridayDraft: boolean; published: string[] }> {
    const cfg = await this.config();
    const out = { lockedWeek: null as string | null, lockedMonth: null as string | null, fridayDraft: false, published: [] as string[] };
    if (!cfg.enabled) return out;
    const prev = previousRanges(cfg, now);
    if (!(await this.boards.periodRow('week', prev.week.key!))) {
      await this.lock('week', prev.week.key!, now);
      out.lockedWeek = prev.week.key;
    }
    if (!(await this.boards.periodRow('month', prev.month.key!))) {
      await this.lock('month', prev.month.key!, now);
      out.lockedMonth = prev.month.key;
    }
    if (cfg.schedule.fridayThanks && isoWeekday(competitionDay(now, cfg.timeZone)) === 5) out.fridayDraft = await this.fridayThanks(cfg, now);
    if (cfg.schedule.autoPublish) {
      const due = await this.db
        .select()
        .from(competitionPeriods)
        .where(and(eq(competitionPeriods.status, 'in_review'), lte(competitionPeriods.reviewUntil, now)));
      for (const p of due) {
        if (await this.openFlags(p.id)) continue;
        await this.publish(p.id, null, { force: false, now });
        out.published.push(p.periodKey);
      }
    }
    return out;
  }

  /* ------------------------------------------------------------------ locking */

  /**
   * Lock a finished week or month: write its standings to competition_results. Returns the period
   * (the existing one when it was already locked). Refuses a period that hasn't ended.
   */
  async lock(kind: PeriodKind, periodKey: string, now = new Date()): Promise<PeriodRow> {
    const cfg = await this.config();
    const range = rangeForKey(periodKey, cfg);
    if (!range || range.period !== kind) throw Errors.validation({ periodKey: kind === 'week' ? 'Use a week such as 2027-W03' : 'Use a month such as 2027-03' });
    const today = competitionDay(now, cfg.timeZone);
    if (range.end! >= today) throw Errors.conflict('That period hasn’t ended yet');

    const created = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`competition-period:${kind}:${periodKey}`}))`);
      const [existing] = await tx
        .select()
        .from(competitionPeriods)
        .where(and(eq(competitionPeriods.kind, kind), eq(competitionPeriods.periodKey, periodKey)))
        .limit(1);
      if (existing) return { row: existing, isNew: false };
      const [row] = await tx
        .insert(competitionPeriods)
        .values({ kind, periodKey, startDay: range.start!, endDay: range.end!, status: 'in_review', lockedAt: now })
        .returning();
      await this.writeResults(tx, cfg, row!, range, now);
      return { row: row!, isNew: true };
    });
    if (!created.isNew) return created.row;
    this.boards.clearCache();
    const period = (await this.boards.periodRow(kind, periodKey))!;
    if (kind === 'week') {
      await this.verificationInvites(cfg, period);
      return period;
    }
    await this.raiseFlags(cfg, period, range);
    return (await this.boards.periodRow(kind, periodKey))!;
  }

  /** Standings, participants, Chapter Cup, status and review window for a freshly locked (or recomputed) period. */
  private async writeResults(tx: Parameters<Parameters<Db['transaction']>[0]>[0], cfg: CompetitionSettings, period: PeriodRow, range: PeriodRange, now: Date) {
    const month = period.kind === 'month';
    for (const board of LeaderboardBoard.options) {
      for (const scope of SCOPES) {
        const keep = month || scope === 'africa' ? sql`` : sql`where r.rank <= ${WEEK_SCOPE_KEEP}`;
        await tx.execute(sql`
          insert into competition_results (period_id, board, scope, scope_id, user_id, rank, points, tier)
          select ${period.id}::uuid, ${board}, ${scope}, r.scope_id, r.user_id, r.rank, r.points, ${month ? tierCaseSql(cfg) : sql`null::text`}
          from (${this.boards.rankedSql(cfg, board, range, scope, null, now)}) r ${keep}`);
      }
    }
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(competitionResults)
      .where(and(eq(competitionResults.periodId, period.id), eq(competitionResults.board, 'overall'), eq(competitionResults.scope, 'africa')))) as [{ n: number }];
    if (month && cfg.chapterCup.enabled) await this.writeChapterCup(tx, cfg, period, range);
    // Weeks need no review; an empty month has nothing to review either.
    const published = !month || n === 0;
    await tx
      .update(competitionPeriods)
      .set({
        participants: n,
        status: published && period.status !== 'published' ? 'published' : period.status,
        publishedAt: published ? (period.publishedAt ?? now) : period.publishedAt,
        reviewUntil: month ? addWorkingDays(period.lockedAt ?? now, cfg.schedule.reviewWorkingDays) : null,
      })
      .where(eq(competitionPeriods.id, period.id));
  }

  /** Chapter Cup: average points per active member (≥ activeMinPoints this month) per home chapter. */
  private async writeChapterCup(tx: Parameters<Parameters<Db['transaction']>[0]>[0], cfg: CompetitionSettings, period: PeriodRow, range: PeriodRange) {
    const staff = cfg.eligibility.excludeStaff ? sql`and not ${teamSql('u')}` : sql``;
    await tx.execute(sql`
      insert into chapter_cup_results (period_id, chapter_id, active_members, total_points, avg_points_x100, rank)
      select ${period.id}::uuid, c.chapter_id, c.active, c.total, c.avg_x100,
        (row_number() over (order by c.avg_x100 desc, c.total desc, c.chapter_id))::int
      from (
        select m.chapter_id, count(*)::int as active, sum(m.points)::int as total,
          round(sum(m.points) * 100.0 / count(*))::int as avg_x100
        from (
          select pe.chapter_id, pe.user_id, sum(pe.points)::int as points
          from point_entries pe join users u on u.id = pe.user_id
          where pe.chapter_id is not null and pe.day between ${range.start}::date and ${range.end}::date and u.status = 'active' ${staff}
          group by 1, 2
          having sum(pe.points) >= ${cfg.chapterCup.activeMinPoints}
        ) m
        join chapters ch on ch.id = m.chapter_id
        group by m.chapter_id
        having count(*) >= ${cfg.chapterCup.minActiveMembers}
      ) c`);
  }

  /**
   * Recompute a locked period from the ledger (after the team reversed points on a flag). Keeps its
   * status, flags and review window; a published period's awards are not touched.
   */
  async recompute(periodId: string, now = new Date()): Promise<void> {
    const cfg = await this.config();
    const [period] = await this.db.select().from(competitionPeriods).where(eq(competitionPeriods.id, periodId)).limit(1);
    if (!period) throw Errors.notFound('That period');
    const range = rangeForKey(period.periodKey, cfg)!;
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`competition-period:${period.kind}:${period.periodKey}`}))`);
      await tx.delete(competitionResults).where(eq(competitionResults.periodId, periodId));
      await tx.delete(chapterCupResults).where(eq(chapterCupResults.periodId, periodId));
      await this.writeResults(tx, cfg, period, range, now);
    });
    this.boards.clearCache();
  }

  /* ------------------------------------------------------------------ review */

  async openFlags(periodId: string): Promise<number> {
    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(fairPlayFlags)
      .where(and(eq(fairPlayFlags.periodId, periodId), eq(fairPlayFlags.status, 'open')))) as [{ n: number }];
    return n;
  }

  /**
   * Fair-play flags for a locked month (unique per period, member and kind, so safe to repeat):
   *  - spike: in the top fairPlay.reviewTopN, the last 3 days averaged more than spikeMultiplier ×
   *    the member's daily average for the month;
   *  - unverified_winner: a Top Voice or T5–T3 member without the green Verified badge.
   */
  private async raiseFlags(cfg: CompetitionSettings, period: PeriodRow, range: PeriodRange) {
    const top = await this.boards.locked(period.id, 'overall', 'africa', null);
    const reviewed = top.slice(0, cfg.fairPlay.reviewTopN);
    const flags: { userId: string; kind: 'spike' | 'unverified_winner'; detail: string }[] = [];
    if (reviewed.length) {
      const last3Start = addDays(range.end!, -2);
      const days = Math.round((Date.parse(range.end!) - Date.parse(range.start!)) / 86_400_000) + 1;
      const rows = await this.db.execute<{ user_id: string; last3: number }>(sql`
        select pe.user_id, coalesce(sum(pe.points), 0)::int as last3 from point_entries pe
        where pe.user_id in (${sql.join(reviewed.map((r) => sql`${r.userId}::uuid`), sql`, `)})
          and pe.day between ${last3Start}::date and ${range.end}::date
        group by 1`);
      const last3 = new Map(rows.rows.map((r) => [r.user_id, Number(r.last3)]));
      for (const r of reviewed) {
        const avg = r.points / days;
        const recent = (last3.get(r.userId) ?? 0) / 3;
        if (avg > 0 && recent > cfg.fairPlay.spikeMultiplier * avg)
          flags.push({
            userId: r.userId,
            kind: 'spike',
            detail: `Rank ${r.rank}: ${last3.get(r.userId)} MP in the last 3 days (${recent.toFixed(1)}/day) against ${avg.toFixed(1)}/day for the month`,
          });
      }
    }
    if (cfg.eligibility.winnersMustBeVerified) {
      const winners = new Map<string, string>();
      for (const r of top) if (r.tier && ['T5', 'T4', 'T3'].includes(r.tier)) winners.set(r.userId, `Rank ${r.rank} (${r.tier}) without the Verified badge`);
      if (cfg.topVoice.enabled) {
        const tv = cfg.topVoice.board === 'overall' ? top[0] : (await this.boards.locked(period.id, cfg.topVoice.board, 'africa', null))[0];
        if (tv && !winners.has(tv.userId)) winners.set(tv.userId, 'Top Voice without the Verified badge');
      }
      if (winners.size) {
        const unverified = await this.db
          .select({ id: users.id })
          .from(users)
          .where(and(inArray(users.id, [...winners.keys()]), sql`${users.verifiedAt} is null`));
        for (const u of unverified) flags.push({ userId: u.id, kind: 'unverified_winner', detail: winners.get(u.id)! });
      }
    }
    if (flags.length)
      await this.db
        .insert(fairPlayFlags)
        .values(flags.map((f) => ({ periodId: period.id, ...f })))
        .onConflictDoNothing();
  }

  /* ------------------------------------------------------------------ publishing */

  /**
   * Publish a locked month: statuses for the winners, a results notification for everyone with a
   * tier, then status 'published'. Refuses while flags are open unless forced. Idempotent.
   */
  async publish(periodId: string, actorId: string | null, opts: { force?: boolean; now?: Date } = {}): Promise<PeriodRow> {
    const now = opts.now ?? new Date();
    const cfg = await this.config();
    const [period] = await this.db.select().from(competitionPeriods).where(eq(competitionPeriods.id, periodId)).limit(1);
    if (!period) throw Errors.notFound('That period');
    if (period.status === 'published') return period;
    if (!opts.force && (await this.openFlags(periodId))) throw Errors.conflict('Decide the open fair-play flags first, or publish anyway');
    const claimed = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`competition-publish:${periodId}`}))`);
      const [row] = await tx
        .update(competitionPeriods)
        .set({ status: 'published', publishedAt: now, publishedBy: actorId })
        .where(and(eq(competitionPeriods.id, periodId), eq(competitionPeriods.status, 'in_review')))
        .returning();
      return row ?? null;
    });
    if (!claimed) return (await this.boards.periodRow(period.kind as PeriodKind, period.periodKey))!;
    this.boards.clearCache();
    if (claimed.kind === 'month') {
      await this.statuses.awardMonth(claimed, cfg, now);
      await this.tellResults(claimed);
    }
    return claimed;
  }

  /** "March results are out: you finished #12 (Qualifier)" for every member with a tier. */
  private async tellResults(period: PeriodRow) {
    const cfg = await this.config();
    const rows = (await this.boards.locked(period.id, 'overall', 'africa', null)).filter((r) => r.tier);
    const month = monthLabel(period.periodKey);
    for (const r of rows) {
      const tier = cfg.tiers.find((t) => t.key === r.tier);
      try {
        await this.notify.notify({
          userId: r.userId,
          type: 'competition_results',
          objectType: 'competition_period',
          objectId: period.id,
          segments: [
            { text: `${month} results are out: you finished `, strong: false },
            { text: `#${r.rank}`, strong: true },
            { text: tier ? ` (${tier.name})` : '', strong: false },
          ],
          href: `/competition/results?periodKey=${period.periodKey}`,
          icon: 'trending',
          dedupeKey: `results:${period.id}`,
        });
      } catch (err) {
        this.logger.warn(`Could not notify results to ${r.userId}: ${(err as Error).message}`);
      }
    }
  }

  /* ------------------------------------------------------------------ weekly extras */

  /** Unverified members in a locked week's Top N: invite them to get verified (once per week). */
  private async verificationInvites(cfg: CompetitionSettings, period: PeriodRow) {
    if (!cfg.verifiedFastTrack.enabled) return;
    const top = (await this.boards.locked(period.id, 'overall', 'africa', null)).slice(0, cfg.verifiedFastTrack.topN);
    if (!top.length) return;
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, top.map((r) => r.userId)), sql`${users.verifiedAt} is null`));
    for (const u of rows) {
      const rank = top.find((r) => r.userId === u.id)!.rank;
      try {
        await this.notify.notify({
          userId: u.id,
          type: 'competition_verify_invite',
          objectType: 'competition_period',
          objectId: period.id,
          segments: [
            { text: `You finished #${rank} last week. `, strong: false },
            { text: 'Get verified', strong: true },
            { text: ' so you can win monthly prizes.', strong: false },
          ],
          href: '/settings/verification',
          icon: 'shield',
          dedupeKey: `verify-invite:${period.periodKey}`,
          windowMinutes: 60 * 24 * 7,
        });
      } catch (err) {
        this.logger.warn(`Could not send the verification invite to ${u.id}: ${(err as Error).message}`);
      }
    }
  }

  /**
   * Friday thank-you: a held draft in the content calendar from the official Charter Mission account
   * (Messages settings), naming this week's Top N so far. Held, so nothing is posted until the team
   * edits and releases it. Skipped (logged) when no official account is set.
   */
  async fridayThanks(cfg: CompetitionSettings, now = new Date()): Promise<boolean> {
    const week = currentRange('week', cfg, now);
    const { senderId } = await this.settings.get('messaging');
    if (!senderId) {
      this.logger.log('Friday thank-you skipped: no official account is set in Messages settings');
      return false;
    }
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`competition-friday:${week.key}`}))`);
      const [exists] = await tx
        .select({ id: postDrafts.id })
        .from(postDrafts)
        .where(sql`${postDrafts.payload}->>'competitionThanks' = ${week.key}`)
        .limit(1);
      if (exists) return false;
      const top = (await this.boards.live('overall', week, 'africa', null)).slice(0, cfg.schedule.fridayThanksTopN);
      if (!top.length) return false;
      const refs = await this.members.refs(top.map((r) => r.userId));
      const names = top.map((r) => `${r.rank}. ${refs.get(r.userId)?.name ?? 'Member'} (@${refs.get(r.userId)?.handle ?? ''})`);
      const body = [
        `Thank you to this week’s most active members on Charter Mission!`,
        '',
        ...names,
        '',
        'Every post, answer, event and invitation helps the community grow. See the full board on the Leaderboard.',
      ].join('\n');
      // Friday 16:00 UTC; the team can reschedule it in the calendar.
      const at = new Date(`${competitionDay(now, cfg.timeZone)}T16:00:00Z`);
      await tx.insert(postDrafts).values({
        authorId: senderId,
        payload: { type: 'standard', body, visibility: 'public', attachmentIds: [], kind: 'standard', competitionThanks: week.key },
        status: 'held',
        scheduledFor: at.getTime() > now.getTime() ? at : new Date(now.getTime() + 60 * 60_000),
        source: 'claude',
      });
      return true;
    });
  }
}

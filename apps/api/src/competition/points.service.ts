import { Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import type { CompetitionSettings, Level, PointsBoard, RuledAction } from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { memberProfiles, memberStats, pointEntries, users } from '../db/schema.js';
import { SettingsService } from '../infra/settings.service.js';
import { teamSql } from './team.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type AwardInput = {
  /** Stops the same thing scoring twice: "post:<id>", "visit:<day>", "react:<postId>:<reactorId>". */
  dedupeKey: string;
  reason: string;
  subjectType?: string;
  subjectId?: string;
  /** When it happened (default now); decides the competition day. */
  at?: Date;
  /** Use instead of the rule's points (streak bonuses). */
  points?: number;
};

export type AwardResult = { granted: number; requested: number; entryId: string | null };

/** YYYY-MM-DD of `at` in `timeZone`. */
export function competitionDay(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The level a total reaches, and the next one. */
export function levelFor(levels: Level[], total: number): { current: Level; next: Level | null } {
  const sorted = [...levels].sort((a, b) => a.minPoints - b.minPoints);
  let current = sorted[0]!;
  for (const l of sorted) if (total >= l.minPoints) current = l;
  const next = sorted.find((l) => l.minPoints > current.minPoints) ?? null;
  return { current, next };
}

/**
 * The points ledger (CM-MP-002). Everything that earns, takes back or adjusts points goes
 * through here, so the daily cap, per-day limits, duplicates and totals are handled once.
 * Awards are serialised per member with an advisory lock, so the cap holds under concurrency.
 */
@Injectable()
export class PointsService {
  private readonly logger = new Logger('Points');
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
  ) {}

  config(): Promise<CompetitionSettings> {
    return this.settings.get('competition');
  }

  async today(at = new Date()): Promise<string> {
    return competitionDay(at, (await this.config()).timeZone);
  }

  /**
   * Award points for an action under its rule. Never throws for "no points" outcomes
   * (disabled, staff, already scored, per-day limit, cap reached): returns granted 0.
   */
  async award(userId: string, action: RuledAction | 'streak_bonus', input: AwardInput): Promise<AwardResult> {
    const cfg = await this.config();
    const none: AwardResult = { granted: 0, requested: 0, entryId: null };
    if (!cfg.enabled) return none;
    let board: PointsBoard;
    let capped: boolean;
    let points: number;
    let maxPerDay: number | null = null;
    if (action === 'streak_bonus') {
      board = 'presence';
      capped = false;
      points = input.points ?? 0;
    } else {
      const rule = cfg.rules[action];
      if (!rule?.enabled) return none;
      board = rule.board;
      capped = rule.capped;
      points = input.points ?? rule.points;
      maxPerDay = rule.maxPerDay;
    }
    if (points <= 0) return none;
    const at = input.at ?? new Date();
    const day = competitionDay(at, cfg.timeZone);

    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`points:${userId}`}))`);
        const [member] = await tx
          .select({ isStaff: sql<boolean>`${teamSql('users')}`, status: users.status, chapterId: memberProfiles.homeChapterId, countryCode: memberProfiles.countryCode })
          .from(users)
          .leftJoin(memberProfiles, eq(memberProfiles.userId, users.id))
          .where(eq(users.id, userId))
          .limit(1);
        if (!member || member.status !== 'active') return none;
        if (cfg.eligibility.excludeStaff && member.isStaff) return none;

        const [dup] = await tx
          .select({ id: pointEntries.id })
          .from(pointEntries)
          .where(and(eq(pointEntries.userId, userId), eq(pointEntries.action, action), eq(pointEntries.dedupeKey, input.dedupeKey), isNull(pointEntries.reversalOf)))
          .limit(1);
        if (dup) return none;

        if (maxPerDay != null) {
          const [{ n }] = (await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(pointEntries)
            .where(and(eq(pointEntries.userId, userId), eq(pointEntries.action, action), eq(pointEntries.day, day), isNull(pointEntries.reversalOf), isNull(pointEntries.reversedAt)))) as [{ n: number }];
          if (n >= maxPerDay) return none;
        }

        let granted = points;
        if (capped) {
          const used = await this.cappedUsed(tx, userId, day);
          granted = Math.max(0, Math.min(points, cfg.dailyCap - used));
        }

        const [row] = await tx
          .insert(pointEntries)
          .values({
            userId,
            action,
            board,
            points: granted,
            requested: points,
            capped,
            dedupeKey: input.dedupeKey,
            subjectType: input.subjectType ?? null,
            subjectId: input.subjectId ?? null,
            reason: input.reason,
            day,
            chapterId: member.chapterId ?? null,
            countryCode: member.countryCode ?? null,
            createdAt: at,
          })
          .onConflictDoNothing()
          .returning({ id: pointEntries.id });
        if (!row) return none;
        if (granted) await this.bumpTotal(tx, userId, granted, cfg);
        return { granted, requested: points, entryId: row.id };
      });
    } catch (err) {
      this.logger.warn(`award ${action} for ${userId} failed: ${(err as Error).message}`);
      return none;
    }
  }

  /** Points from capped actions already earned on `day`. */
  private async cappedUsed(tx: Tx | Db, userId: string, day: string): Promise<number> {
    const [{ used }] = (await tx
      .select({ used: sql<number>`coalesce(sum(${pointEntries.points}), 0)::int` })
      .from(pointEntries)
      .where(and(eq(pointEntries.userId, userId), eq(pointEntries.day, day), eq(pointEntries.capped, true), isNull(pointEntries.reversalOf), isNull(pointEntries.reversedAt)))) as [{ used: number }];
    return used;
  }

  async cappedToday(userId: string): Promise<number> {
    return this.cappedUsed(this.db, userId, await this.today());
  }

  /**
   * Take points back: every live (not yet reversed) entry matching the filter gets a negative
   * twin with the reason. Returns how many points were removed.
   */
  async reverse(
    filter: { userId?: string; action?: string; dedupeKey?: string; subjectType?: string; subjectId?: string; entryId?: string; fromDay?: string; toDay?: string },
    reason: string,
    actorId: string | null = null,
  ): Promise<number> {
    const conds = [isNull(pointEntries.reversalOf), isNull(pointEntries.reversedAt)];
    if (filter.entryId) conds.push(eq(pointEntries.id, filter.entryId));
    if (filter.userId) conds.push(eq(pointEntries.userId, filter.userId));
    if (filter.action) conds.push(eq(pointEntries.action, filter.action));
    if (filter.dedupeKey) conds.push(eq(pointEntries.dedupeKey, filter.dedupeKey));
    if (filter.subjectType) conds.push(eq(pointEntries.subjectType, filter.subjectType));
    if (filter.subjectId) conds.push(eq(pointEntries.subjectId, filter.subjectId));
    if (filter.fromDay) conds.push(gte(pointEntries.day, filter.fromDay));
    if (filter.toDay) conds.push(lte(pointEntries.day, filter.toDay));
    if (conds.length === 2) throw new Error('reverse() needs a filter');
    const cfg = await this.config();
    const today = competitionDay(new Date(), cfg.timeZone);
    return this.db.transaction(async (tx) => {
      const rows = await tx.select().from(pointEntries).where(and(...conds)).for('update');
      let removed = 0;
      const perUser = new Map<string, number>();
      for (const r of rows) {
        await tx.update(pointEntries).set({ reversedAt: new Date(), reversalReason: reason }).where(eq(pointEntries.id, r.id));
        if (r.points === 0) continue;
        await tx.insert(pointEntries).values({
          userId: r.userId,
          action: r.action,
          board: r.board,
          points: -r.points,
          requested: -r.points,
          capped: false,
          dedupeKey: `reversal:${r.id}`,
          subjectType: r.subjectType,
          subjectId: r.subjectId,
          reason: r.reason,
          // The reversal counts in the period the points were earned in, so boards stay honest.
          day: r.day < today ? r.day : today,
          chapterId: r.chapterId,
          countryCode: r.countryCode,
          reversalOf: r.id,
          reversalReason: reason,
          actorId,
        });
        removed += r.points;
        perUser.set(r.userId, (perUser.get(r.userId) ?? 0) - r.points);
      }
      for (const [uid, delta] of perUser) await this.bumpTotal(tx, uid, delta, cfg);
      return removed;
    });
  }

  /** Put back points a reversal took (an appeal was upheld): reverses the reversal row. */
  async restore(reversalEntryId: string, actorId: string | null): Promise<number> {
    const [rev] = await this.db.select().from(pointEntries).where(eq(pointEntries.id, reversalEntryId)).limit(1);
    if (!rev?.reversalOf) return 0;
    const cfg = await this.config();
    return this.db.transaction(async (tx) => {
      await tx.insert(pointEntries).values({
        userId: rev.userId,
        action: rev.action,
        board: rev.board,
        points: -rev.points,
        requested: -rev.points,
        capped: false,
        dedupeKey: `restore:${rev.id}`,
        subjectType: rev.subjectType,
        subjectId: rev.subjectId,
        reason: `${rev.reason} (restored on appeal)`,
        day: rev.day,
        chapterId: rev.chapterId,
        countryCode: rev.countryCode,
        actorId,
      }).onConflictDoNothing();
      await this.bumpTotal(tx, rev.userId, -rev.points, cfg);
      return -rev.points;
    });
  }

  /** Staff adjustment (positive or negative), with a reason the member sees. */
  async adjust(userId: string, points: number, board: PointsBoard, reason: string, actorId: string): Promise<string> {
    const cfg = await this.config();
    const day = competitionDay(new Date(), cfg.timeZone);
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select({ chapterId: memberProfiles.homeChapterId, countryCode: memberProfiles.countryCode }).from(memberProfiles).where(eq(memberProfiles.userId, userId)).limit(1);
      const [row] = await tx
        .insert(pointEntries)
        .values({
          userId,
          action: 'manual_adjustment',
          board,
          points,
          requested: points,
          capped: false,
          dedupeKey: `manual:${crypto.randomUUID()}`,
          reason,
          day,
          chapterId: p?.chapterId ?? null,
          countryCode: p?.countryCode ?? null,
          actorId,
        })
        .returning({ id: pointEntries.id });
      await this.bumpTotal(tx, userId, points, cfg);
      return row!.id;
    });
  }

  /**
   * A visit on the member app: the daily-visit award, then the streak (and its bonuses).
   * Cheap when already counted today (one indexed lookup on member_stats).
   */
  async recordVisit(userId: string, at = new Date()): Promise<void> {
    const cfg = await this.config();
    if (!cfg.enabled) return;
    const day = competitionDay(at, cfg.timeZone);
    const [stats] = await this.db.select().from(memberStats).where(eq(memberStats.userId, userId)).limit(1);
    if (stats?.lastActiveDay === day) return;

    await this.award(userId, 'daily_visit', { dedupeKey: `visit:${day}`, reason: 'Daily visit', at });

    const prev = stats?.lastActiveDay ?? null;
    const current = prev === addDays(day, -1) ? (stats?.currentStreak ?? 0) + 1 : 1;
    const longest = Math.max(stats?.longestStreak ?? 0, current);
    await this.db
      .insert(memberStats)
      .values({ userId, currentStreak: current, longestStreak: longest, lastActiveDay: day })
      .onConflictDoUpdate({ target: memberStats.userId, set: { currentStreak: current, longestStreak: longest, lastActiveDay: day } });

    if (!cfg.streak.enabled || !cfg.streak.milestones.length) return;
    const milestone = streakMilestoneHit(cfg, current);
    if (milestone)
      await this.award(userId, 'streak_bonus', {
        dedupeKey: `streak:${day}`,
        reason: `${milestone.days}-day streak`,
        points: milestone.points,
        at,
      });
  }

  /** Adds delta to the member's total and moves their level. */
  private async bumpTotal(tx: Tx, userId: string, delta: number, cfg: CompetitionSettings) {
    const [row] = await tx
      .insert(memberStats)
      .values({ userId, totalPoints: delta })
      .onConflictDoUpdate({ target: memberStats.userId, set: { totalPoints: sql`${memberStats.totalPoints} + ${delta}` } })
      .returning({ total: memberStats.totalPoints, levelKey: memberStats.levelKey });
    const { current } = levelFor(cfg.levels, row!.total);
    if (current.key !== row!.levelKey) await tx.update(memberStats).set({ levelKey: current.key }).where(eq(memberStats.userId, userId));
  }

  /** Recompute every member's total and level from the ledger (after changing levels in the configurator). */
  async rebuildStats(): Promise<number> {
    const cfg = await this.config();
    const totals = await this.db
      .select({ userId: pointEntries.userId, total: sql<number>`coalesce(sum(${pointEntries.points}),0)::int` })
      .from(pointEntries)
      .groupBy(pointEntries.userId);
    for (const t of totals) {
      const key = levelFor(cfg.levels, t.total).current.key;
      await this.db
        .insert(memberStats)
        .values({ userId: t.userId, totalPoints: t.total, levelKey: key })
        .onConflictDoUpdate({ target: memberStats.userId, set: { totalPoints: t.total, levelKey: key } });
    }
    return totals.length;
  }
}

/** The milestone a streak of `current` days reaches today, if any (cycles when repeatAfterLast). */
export function streakMilestoneHit(cfg: CompetitionSettings, current: number) {
  const ms = [...cfg.streak.milestones].sort((a, b) => a.days - b.days);
  if (!ms.length) return null;
  const last = ms[ms.length - 1]!.days;
  const d = cfg.streak.repeatAfterLast && current > last ? ((current - 1) % last) + 1 : current;
  return ms.find((m) => m.days === d) ?? null;
}

/** The next milestone after `current` days. */
export function nextStreakMilestone(cfg: CompetitionSettings, current: number) {
  const ms = [...cfg.streak.milestones].sort((a, b) => a.days - b.days);
  if (!ms.length || !cfg.streak.enabled) return null;
  const last = ms[ms.length - 1]!.days;
  const d = cfg.streak.repeatAfterLast && current >= last ? current % last : current;
  return ms.find((m) => m.days > d) ?? null;
}

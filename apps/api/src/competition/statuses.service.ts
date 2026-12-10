import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  TIER_ORDER,
  type AdminStatusRow,
  type CompetitionSettings,
  type GrantStatusInput,
  type MemberHonours,
  type StatusAwardKind,
  type StatusAwardView,
  type TierKey,
} from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapterCupResults, competitionPeriods, competitionResults, statusAwards, users } from '../db/schema.js';
import { Errors } from '../common/errors.js';
import { MembersService } from '../core/members.service.js';
import { NotifyService } from '../core/notify.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { loadHonours } from './honours.js';
import { monthLabel } from './periods.js';
import { LeaderboardService } from './leaderboard.service.js';

type AwardRow = typeof statusAwards.$inferSelect;
type PeriodRow = typeof competitionPeriods.$inferSelect;

const DAY = 86_400_000;

/** T5 is best: true when `tier` is `min` or better. */
export function tierAtLeast(tier: string | null | undefined, min: TierKey): boolean {
  if (!tier) return false;
  const i = TIER_ORDER.indexOf(tier as TierKey);
  return i >= 0 && i <= TIER_ORDER.indexOf(min);
}

/** The month key before "2027-03". */
function prevMonthKey(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Statuses (CM-MP-002 §statuses): what a published month gives its winners, honours on the
 * member's photo (gold frame / ring) and the console's grant / revoke. Awards with a period are
 * unique per member, kind, period and chapter (status_awards_once_uq), so publishing twice never
 * awards twice; permanent stamps without a period are checked by label.
 */
@Injectable()
export class StatusesService {
  private readonly logger = new Logger('Statuses');

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly members: MembersService,
    private readonly notify: NotifyService,
    private readonly boards: LeaderboardService,
  ) {}

  /* ------------------------------------------------------------------ reading */

  honoursFor(userIds: string[]): Promise<Map<string, MemberHonours>> {
    return loadHonours(this.db, userIds);
  }

  async honoursOf(userId: string): Promise<MemberHonours> {
    return (await this.honoursFor([userId])).get(userId) ?? { goldFrame: false, goldRing: false };
  }

  /** Members highlighted in member search right now (optional ranking boost for search). */
  async searchHighlighted(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const now = new Date();
    const rows = await this.db
      .selectDistinct({ userId: statusAwards.userId })
      .from(statusAwards)
      .where(and(inArray(statusAwards.userId, userIds), eq(statusAwards.kind, 'search_highlight'), ...this.liveConds(now)));
    return new Set(rows.map((r) => r.userId));
  }

  private liveConds(now: Date): SQL[] {
    return [isNull(statusAwards.revokedAt), lte(statusAwards.startsAt, now), or(isNull(statusAwards.endsAt), gt(statusAwards.endsAt, now))!];
  }

  /** A member's statuses (not revoked), newest first. Expired monthly badges are kept with active false. */
  async statusesFor(userId: string): Promise<StatusAwardView[]> {
    const rows = await this.db
      .select()
      .from(statusAwards)
      .where(and(eq(statusAwards.userId, userId), isNull(statusAwards.revokedAt)))
      .orderBy(desc(statusAwards.startsAt), desc(statusAwards.createdAt));
    return this.views(rows);
  }

  async views(rows: AwardRow[]): Promise<StatusAwardView[]> {
    const chapters = await this.boards.chapterRefs(rows.map((r) => r.chapterId!).filter(Boolean));
    const now = Date.now();
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as StatusAwardKind,
      label: r.label,
      periodKey: r.periodKey,
      chapter: r.chapterId ? (chapters.get(r.chapterId) ?? null) : null,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt?.toISOString() ?? null,
      active: !r.revokedAt && r.startsAt.getTime() <= now && (!r.endsAt || r.endsAt.getTime() > now),
    }));
  }

  /** GET /admin/competition/statuses */
  async adminList(q: { kind?: StatusAwardKind; active?: boolean; userId?: string; limit?: number }): Promise<AdminStatusRow[]> {
    const now = new Date();
    const conds: SQL[] = [];
    if (q.kind) conds.push(eq(statusAwards.kind, q.kind));
    if (q.userId) conds.push(eq(statusAwards.userId, q.userId));
    if (q.active === true) conds.push(...this.liveConds(now));
    if (q.active === false) conds.push(or(sql`${statusAwards.revokedAt} is not null`, lte(statusAwards.endsAt, now))!);
    const rows = await this.db
      .select()
      .from(statusAwards)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(statusAwards.startsAt), desc(statusAwards.createdAt))
      .limit(q.limit ?? 200);
    const [views, refs] = await Promise.all([this.views(rows), this.members.refs(rows.map((r) => r.userId))]);
    return rows.flatMap((r, i) => {
      const member = refs.get(r.userId);
      if (!member) return [];
      return [{ ...views[i]!, member, revokedAt: r.revokedAt?.toISOString() ?? null, revokeReason: r.revokeReason }];
    });
  }

  /* ------------------------------------------------------------------ granting */

  /** Grant one status (console or publish). Returns the row, or null when the member already holds it. */
  async grant(
    input: { userId: string; kind: StatusAwardKind; label: string; periodKey?: string | null; chapterId?: string | null; endsAt?: Date | null; startsAt?: Date },
    actorId: string | null,
  ): Promise<AwardRow | null> {
    const periodKey = input.periodKey ?? null;
    if (!periodKey) {
      // Permanent stamps have no period: the label ("Top Voice · Mar 2027") makes them unique.
      const [dup] = await this.db
        .select({ id: statusAwards.id })
        .from(statusAwards)
        .where(
          and(
            eq(statusAwards.userId, input.userId),
            eq(statusAwards.kind, input.kind),
            eq(statusAwards.label, input.label),
            isNull(statusAwards.periodKey),
            isNull(statusAwards.revokedAt),
            input.chapterId ? eq(statusAwards.chapterId, input.chapterId) : isNull(statusAwards.chapterId),
          ),
        )
        .limit(1);
      if (dup) return null;
    }
    const [row] = await this.db
      .insert(statusAwards)
      .values({
        userId: input.userId,
        kind: input.kind,
        label: input.label,
        periodKey,
        chapterId: input.chapterId ?? null,
        startsAt: input.startsAt ?? new Date(),
        endsAt: input.endsAt ?? null,
        grantedBy: actorId,
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  /** POST /admin/competition/statuses */
  async grantByAdmin(input: GrantStatusInput, actorId: string): Promise<AwardRow> {
    const [u] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).limit(1);
    if (!u) throw Errors.notFound('That member');
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (endsAt && endsAt.getTime() <= Date.now()) throw Errors.validation({ endsAt: 'Pick a moment in the future' });
    const row = await this.grant({ ...input, endsAt }, actorId);
    if (!row) throw Errors.conflict('The member already holds this status');
    await this.tellAwarded([row]);
    return row;
  }

  async revoke(id: string, reason: string, actorId: string): Promise<AwardRow> {
    const [row] = await this.db
      .update(statusAwards)
      .set({ revokedAt: new Date(), revokedBy: actorId, revokeReason: reason })
      .where(and(eq(statusAwards.id, id), isNull(statusAwards.revokedAt)))
      .returning();
    if (!row) throw Errors.notFound('That status');
    return row;
  }

  /* ------------------------------------------------------------------ monthly publish */

  /**
   * Everything a published month awards (overall and Top Voice boards, Africa scope unless noted).
   * Winners (Top Voice, Chapter Top Voice, Member of the Month, tiers from T3 up) need the green
   * Verified badge when eligibility.winnersMustBeVerified; Top Voice and Member of the Month then go
   * to the next verified member. Returns the new awards (already notified).
   */
  async awardMonth(period: PeriodRow, cfg: CompetitionSettings, now = new Date()): Promise<AwardRow[]> {
    const key = period.periodKey;
    const label = monthLabel(key);
    const after = (days: number) => new Date(now.getTime() + days * DAY);
    const created: AwardRow[] = [];
    const add = async (input: Parameters<StatusesService['grant']>[0]) => {
      const row = await this.grant({ startsAt: now, ...input }, null);
      if (row) created.push(row);
    };

    const overall = await this.boards.locked(period.id, 'overall', 'africa', null);
    const ids = new Set(overall.map((r) => r.userId));
    const tvBoard = cfg.topVoice.board;
    const tvRows = tvBoard === 'overall' ? overall : await this.boards.locked(period.id, tvBoard, 'africa', null);
    tvRows.forEach((r) => ids.add(r.userId));
    const verified = await this.verifiedSet([...ids]);
    const ok = (userId: string) => !cfg.eligibility.winnersMustBeVerified || verified.has(userId);

    // Top Voice: monthly badge + a permanent stamp.
    if (cfg.topVoice.enabled) {
      const tv = tvRows.find((r) => ok(r.userId));
      if (tv) {
        await add({ userId: tv.userId, kind: 'top_voice', label: 'Top Voice', periodKey: key, endsAt: after(cfg.topVoice.badgeDays) });
        await add({ userId: tv.userId, kind: 'top_voice', label: `Top Voice · ${label}`, periodKey: null, endsAt: null });
      }
    }

    // Chapter Top Voice: first on each chapter's Top Voice board.
    const chapterTv = new Map<string, string>();
    if (cfg.topVoice.enabled && cfg.topVoice.chapterTopVoice) {
      const rows = await this.db
        .select({ scopeId: competitionResults.scopeId, userId: competitionResults.userId, rank: competitionResults.rank })
        .from(competitionResults)
        .where(and(eq(competitionResults.periodId, period.id), eq(competitionResults.board, tvBoard), eq(competitionResults.scope, 'chapter')))
        .orderBy(competitionResults.scopeId, competitionResults.rank);
      const chVerified = cfg.eligibility.winnersMustBeVerified ? await this.verifiedSet([...new Set(rows.map((r) => r.userId))]) : null;
      for (const r of rows) {
        if (chapterTv.has(r.scopeId)) continue;
        if (chVerified && !chVerified.has(r.userId)) continue;
        chapterTv.set(r.scopeId, r.userId);
      }
      for (const [chapterId, userId] of chapterTv)
        await add({ userId, kind: 'chapter_top_voice', label: 'Chapter Top Voice', periodKey: key, chapterId, endsAt: after(cfg.topVoice.badgeDays) });
    }

    // Member of the Month (permanent stamp) and the gold frame.
    const mom = overall.find((r) => ok(r.userId));
    if (mom) {
      await add({ userId: mom.userId, kind: 'member_of_month', label: `Member of the Month · ${label}`, periodKey: key, endsAt: null });
      if (cfg.honours.goldFrameDays > 0) await add({ userId: mom.userId, kind: 'gold_frame', label: 'Gold frame', periodKey: key, endsAt: after(cfg.honours.goldFrameDays) });
    }

    // Podium (Top 3) and tier badges. A tier whose badge is also called "Podium" doesn't give a second one.
    const t5Days = cfg.tiers.find((t) => t.key === 'T5')?.badgeDays ?? 30;
    const podium = new Set<string>();
    for (const r of overall.filter((x) => x.rank <= 3 && ok(x.userId))) {
      podium.add(r.userId);
      await add({ userId: r.userId, kind: 'podium', label: 'Podium', periodKey: key, endsAt: after(t5Days) });
    }
    for (const r of overall) {
      const tier = cfg.tiers.find((t) => t.key === r.tier);
      if (!tier || !tier.badgeLabel) continue;
      if (tierAtLeast(tier.key, 'T3') && !ok(r.userId)) continue;
      if (podium.has(r.userId) && tier.badgeLabel.trim().toLowerCase() === 'podium') continue;
      await add({ userId: r.userId, kind: 'tier_badge', label: tier.badgeLabel, periodKey: key, endsAt: tier.badgePermanent ? null : after(tier.badgeDays) });
    }

    // Gold ring: tier goldRingMinTier or better for goldRingMonths months in a row (this one included).
    // It lasts until the next month is published, which ends the rings that month doesn't renew.
    await this.db
      .update(statusAwards)
      .set({ endsAt: now })
      .where(and(eq(statusAwards.kind, 'gold_ring'), ne(statusAwards.periodKey, key), isNull(statusAwards.revokedAt), or(isNull(statusAwards.endsAt), gt(statusAwards.endsAt, now))));
    const ringCandidates = overall.filter((r) => tierAtLeast(r.tier, cfg.honours.goldRingMinTier) && ok(r.userId)).map((r) => r.userId);
    let holders = new Set(ringCandidates);
    let monthKey = key;
    for (let i = 1; i < cfg.honours.goldRingMonths && holders.size; i++) {
      monthKey = prevMonthKey(monthKey);
      const prev = await this.boards.periodRow('month', monthKey);
      if (!prev) {
        holders = new Set();
        break;
      }
      const rows = await this.db
        .select({ userId: competitionResults.userId, tier: competitionResults.tier })
        .from(competitionResults)
        .where(
          and(
            eq(competitionResults.periodId, prev.id),
            eq(competitionResults.board, 'overall'),
            eq(competitionResults.scope, 'africa'),
            inArray(competitionResults.userId, [...holders]),
          ),
        );
      holders = new Set(rows.filter((r) => tierAtLeast(r.tier, cfg.honours.goldRingMinTier)).map((r) => r.userId));
    }
    // 45 days covers the next month and its review; the next publish ends it sooner if not renewed.
    for (const userId of holders) await add({ userId, kind: 'gold_ring', label: 'Gold ring', periodKey: key, endsAt: after(45) });

    // Highlighted in member search.
    if (cfg.honours.searchHighlightDays > 0)
      for (const r of overall.filter((x) => tierAtLeast(x.tier, cfg.honours.searchHighlightMinTier) && ok(x.userId)))
        await add({ userId: r.userId, kind: 'search_highlight', label: 'Highlighted in search', periodKey: key, endsAt: after(cfg.honours.searchHighlightDays) });

    // Chapter Cup: the winning chapter's Chapter Top Voice carries it.
    if (cfg.chapterCup.enabled) {
      const [cup] = await this.db.select().from(chapterCupResults).where(and(eq(chapterCupResults.periodId, period.id), eq(chapterCupResults.rank, 1))).limit(1);
      const holder = cup ? chapterTv.get(cup.chapterId) : undefined;
      if (cup && holder) await add({ userId: holder, kind: 'chapter_cup', label: 'Chapter Cup', periodKey: key, chapterId: cup.chapterId, endsAt: after(cfg.topVoice.badgeDays) });
    }

    await this.tellAwarded(created);
    return created;
  }

  private async verifiedSet(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db.select({ id: users.id }).from(users).where(and(inArray(users.id, ids), sql`${users.verifiedAt} is not null`));
    return new Set(rows.map((r) => r.id));
  }

  /** One notification per award (gold frame / ring and search highlight are told with the badge that brings them). */
  private async tellAwarded(rows: AwardRow[]) {
    for (const r of rows) {
      if (r.kind === 'search_highlight') continue;
      try {
        await this.notify.notify({
          userId: r.userId,
          type: 'competition_status',
          objectType: 'status_award',
          objectId: r.id,
          segments: [{ text: 'You were awarded ', strong: false }, { text: r.label, strong: true }, { text: '. Congratulations!', strong: false }],
          href: '/competition',
          icon: 'check',
          dedupeKey: `status:${r.id}`,
        });
      } catch (err) {
        this.logger.warn(`Could not notify status ${r.id}: ${(err as Error).message}`);
      }
    }
  }
}

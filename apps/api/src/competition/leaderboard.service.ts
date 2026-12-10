import { teamSql } from './team.js';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type {
  CompetitionSettings,
  Leaderboard,
  LeaderboardBoard,
  LeaderboardPeriod,
  LeaderboardQuery,
  LeaderboardRow,
  LeaderboardScope,
  MemberRef,
  RankSummary,
  TierKey,
} from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapterCupResults, chapters, competitionPeriods, competitionResults, countries, memberProfiles, memberStats, statusAwards, users } from '../db/schema.js';
import { Errors } from '../common/errors.js';
import { MembersService } from '../core/members.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { isUuid } from '../moderation/util.js';
import { levelFor } from './points.service.js';
import { currentRange, rangeForKey, type PeriodRange } from './periods.js';
import { profilePercentSql } from './profile-percent.js';

export type Standing = { userId: string; points: number; rank: number; tier: TierKey | null };
export type ChapterRef = { id: string; slug: string; name: string };

/** Ranked board pages are cached this long per query (boards are read far more than points change). */
const CACHE_MS = 60_000;
const CACHE_MAX = 500;

/** The tier a rank falls in (monthly boards only). */
export function tierFor(cfg: CompetitionSettings, rank: number): TierKey | null {
  return cfg.tiers.find((t) => rank >= t.fromRank && rank <= t.toRank)?.key ?? null;
}

/** SQL CASE giving the tier for `r.rank`, for writing locked month results. */
export function tierCaseSql(cfg: CompetitionSettings): SQL {
  if (!cfg.tiers.length) return sql`null::text`;
  const whens = cfg.tiers.map((t) => sql`when r.rank between ${t.fromRank} and ${t.toRank} then ${t.key}`);
  return sql`(case ${sql.join(whens, sql` `)} else null end)`;
}

/**
 * Standings (CM-MP-002 §boards). Live boards are aggregated from the point_entries ledger with the
 * day / chapter / country indexes; locked periods read competition_results. Eligibility (account age,
 * verified email, profile completeness, active, not staff) and the tie-breakers are applied in SQL,
 * so a rank is a member's position among eligible members only, and ranks are unique:
 *   points, then activated referrals, then helpful answers, then who got there first
 *   (latest entry in the period, earlier wins), then user id for a stable order.
 * Reversals are rows with negative points, so a plain sum already takes them into account.
 */
@Injectable()
export class LeaderboardService {
  private cache = new Map<string, { at: number; value: Standing[] }>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly members: MembersService,
  ) {}

  config(): Promise<CompetitionSettings> {
    return this.settings.get('competition');
  }

  clearCache() {
    this.cache.clear();
  }

  /* ------------------------------------------------------------------ SQL */

  /**
   * The ranked standings as one SELECT (user_id, scope_id, points, rank). Without scopeId every
   * chapter / country is ranked separately (partition by scope_id): the cycle uses that to lock a
   * period in one statement per board and scope.
   */
  rankedSql(cfg: CompetitionSettings, board: LeaderboardBoard, range: PeriodRange, scope: LeaderboardScope, scopeId: string | null, now = new Date()): SQL {
    const day = (alias: string) =>
      range.start && range.end ? sql`and ${sql.raw(alias)}.day between ${range.start}::date and ${range.end}::date` : sql``;
    const boardCond = board === 'overall' ? sql`` : sql`and pe.board = ${board}`;
    const scopeExpr = scope === 'chapter' ? sql`pe.chapter_id::text` : scope === 'country' ? sql`pe.country_code` : sql`''::text`;
    const scopeCond =
      scope === 'chapter'
        ? scopeId
          ? sql`and pe.chapter_id = ${scopeId}::uuid`
          : sql`and pe.chapter_id is not null`
        : scope === 'country'
          ? scopeId
            ? sql`and pe.country_code = ${scopeId}`
            : sql`and pe.country_code is not null`
          : sql``;
    const activatedCond =
      range.start && range.end
        ? sql`and (r.activated_at at time zone ${cfg.timeZone})::date between ${range.start}::date and ${range.end}::date`
        : sql``;
    const e = cfg.eligibility;
    const cutoff = new Date(now.getTime() - e.minAccountAgeDays * 86_400_000);
    const elig: SQL[] = [sql`u.status = 'active'`, sql`u.created_at <= ${cutoff.toISOString()}::timestamptz`];
    if (e.requireEmailVerified) elig.push(sql`u.email_verified_at is not null`);
    if (e.excludeStaff) elig.push(sql`not ${teamSql('u')}`);
    if (e.minProfilePercent > 0) elig.push(sql`${profilePercentSql()} >= ${e.minProfilePercent}`);
    return sql`
      with pts as (
        select pe.user_id, ${scopeExpr} as scope_id, sum(pe.points)::int as points, max(pe.created_at) as last_at
        from point_entries pe
        where true ${day('pe')} ${boardCond} ${scopeCond}
        group by 1, 2
        having sum(pe.points) > 0
      ),
      helpful as (
        select pe.user_id, count(*)::int as n from point_entries pe
        where pe.action = 'helpful_answer' and pe.reversal_of is null and pe.reversed_at is null ${day('pe')}
          and pe.user_id in (select user_id from pts)
        group by 1
      ),
      act as (
        select r.inviter_id as user_id, count(*)::int as n from referrals r
        where r.activated_at is not null ${activatedCond} and r.inviter_id in (select user_id from pts)
        group by 1
      )
      select pts.user_id, pts.scope_id, pts.points,
        (row_number() over (
          partition by pts.scope_id
          order by pts.points desc, coalesce(act.n, 0) desc, coalesce(helpful.n, 0) desc, pts.last_at asc, pts.user_id
        ))::int as rank
      from pts
      join users u on u.id = pts.user_id
      join member_profiles mp on mp.user_id = pts.user_id
      left join helpful on helpful.user_id = pts.user_id
      left join act on act.user_id = pts.user_id
      where ${sql.join(elig, sql` and `)}`;
  }

  /* ------------------------------------------------------------------ standings */

  private remember(key: string, value: Standing[]) {
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: Date.now(), value });
  }

  /** Live standings for one board, range and scope (cached for a minute). */
  async live(board: LeaderboardBoard, range: PeriodRange, scope: LeaderboardScope, scopeId: string | null): Promise<Standing[]> {
    if (scope !== 'africa' && !scopeId) return [];
    const key = `live|${board}|${range.period}|${range.key ?? ''}|${scope}|${scopeId ?? ''}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const cfg = await this.config();
    const rows = await this.db.execute<{ user_id: string; points: number; rank: number }>(
      sql`select user_id, points, rank from (${this.rankedSql(cfg, board, range, scope, scopeId)}) r order by rank`,
    );
    const value = rows.rows.map((r) => ({
      userId: r.user_id,
      points: Number(r.points),
      rank: Number(r.rank),
      tier: range.period === 'month' ? tierFor(cfg, Number(r.rank)) : null,
    }));
    this.remember(key, value);
    return value;
  }

  /** Locked standings of a period (competition_results). */
  async locked(periodId: string, board: LeaderboardBoard, scope: LeaderboardScope, scopeId: string | null): Promise<Standing[]> {
    const key = `locked|${periodId}|${board}|${scope}|${scopeId ?? ''}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const rows = await this.db
      .select({ userId: competitionResults.userId, points: competitionResults.points, rank: competitionResults.rank, tier: competitionResults.tier })
      .from(competitionResults)
      .where(
        and(
          eq(competitionResults.periodId, periodId),
          eq(competitionResults.board, board),
          eq(competitionResults.scope, scope),
          eq(competitionResults.scopeId, scope === 'africa' ? '' : (scopeId ?? '')),
        ),
      )
      .orderBy(competitionResults.rank);
    const value = rows.map((r) => ({ ...r, tier: (r.tier as TierKey | null) ?? null }));
    this.remember(key, value);
    return value;
  }

  /** Points a member has in a range and scope, whether or not they rank. */
  async pointsOf(userId: string, board: LeaderboardBoard, range: PeriodRange, scope: LeaderboardScope, scopeId: string | null): Promise<number> {
    if (scope !== 'africa' && !scopeId) return 0;
    const conds: SQL[] = [sql`pe.user_id = ${userId}::uuid`];
    if (range.start && range.end) conds.push(sql`pe.day between ${range.start}::date and ${range.end}::date`);
    if (board !== 'overall') conds.push(sql`pe.board = ${board}`);
    if (scope === 'chapter') conds.push(sql`pe.chapter_id = ${scopeId}::uuid`);
    if (scope === 'country') conds.push(sql`pe.country_code = ${scopeId}`);
    const r = await this.db.execute<{ n: number }>(sql`select coalesce(sum(pe.points), 0)::int as n from point_entries pe where ${sql.join(conds, sql` and `)}`);
    return Number(r.rows[0]?.n ?? 0);
  }

  /* ------------------------------------------------------------------ queries */

  /** The viewer's home chapter and country (default scope ids). */
  async homeOf(userId: string): Promise<{ chapterId: string | null; countryCode: string | null }> {
    const [p] = await this.db
      .select({ chapterId: memberProfiles.homeChapterId, countryCode: memberProfiles.countryCode })
      .from(memberProfiles)
      .where(eq(memberProfiles.userId, userId))
      .limit(1);
    return { chapterId: p?.chapterId ?? null, countryCode: p?.countryCode ?? null };
  }

  /** Resolve the range of a query: a past week / month key, or the current one. */
  rangeOf(cfg: CompetitionSettings, period: LeaderboardPeriod, periodKey: string | undefined, now = new Date()): PeriodRange {
    if (period === 'all' || !periodKey) return currentRange(period, cfg, now);
    const r = rangeForKey(periodKey, cfg);
    if (!r || r.period !== period) throw Errors.validation({ periodKey: period === 'week' ? 'Use a week such as 2027-W03' : 'Use a month such as 2027-03' });
    return r;
  }

  async periodRow(kind: 'week' | 'month', key: string) {
    const [row] = await this.db
      .select()
      .from(competitionPeriods)
      .where(and(eq(competitionPeriods.kind, kind), eq(competitionPeriods.periodKey, key)))
      .limit(1);
    return row ?? null;
  }

  /** Standings for a query: locked results when the period has been locked, live otherwise. */
  async standings(
    cfg: CompetitionSettings,
    board: LeaderboardBoard,
    range: PeriodRange,
    scope: LeaderboardScope,
    scopeId: string | null,
  ): Promise<{ rows: Standing[]; final: boolean; lockedAt: Date | null }> {
    if (range.period !== 'all' && range.key) {
      const period = await this.periodRow(range.period, range.key);
      if (period) return { rows: await this.locked(period.id, board, scope, scopeId), final: period.status === 'published', lockedAt: period.lockedAt };
    }
    return { rows: await this.live(board, range, scope, scopeId), final: false, lockedAt: null };
  }

  /** GET /competition/leaderboard (and the console's copy). */
  async board(q: LeaderboardQuery, viewerId: string | null): Promise<Leaderboard> {
    const cfg = await this.config();
    const range = this.rangeOf(cfg, q.period, q.periodKey);
    let scopeId: string | null = null;
    if (q.scope !== 'africa') {
      if (q.scopeId) scopeId = q.scope === 'country' ? q.scopeId.toUpperCase() : q.scopeId.toLowerCase();
      else if (viewerId) {
        const home = await this.homeOf(viewerId);
        scopeId = q.scope === 'chapter' ? home.chapterId : home.countryCode;
      }
      if (scopeId && q.scope === 'chapter' && !isUuid(scopeId)) throw Errors.notFound('That chapter');
      if (scopeId && q.scope === 'country' && !/^[A-Z]{2}$/.test(scopeId)) throw Errors.notFound('That country');
    }
    const scopeName = await this.scopeName(q.scope, scopeId);
    const empty: Leaderboard = {
      board: q.board,
      period: q.period,
      periodKey: range.key,
      scope: q.scope,
      scopeId,
      scopeName,
      final: false,
      total: 0,
      rows: [],
      me: null,
      updatedAt: new Date().toISOString(),
    };
    if (!cfg.enabled) return empty;
    const { rows, final, lockedAt } = await this.standings(cfg, q.board, range, q.scope, scopeId);
    const page = rows.slice(q.offset, q.offset + q.limit);
    const mine = viewerId ? rows.find((r) => r.userId === viewerId) : undefined;
    const meOutside = mine && !page.includes(mine) ? mine : undefined;
    const built = await this.rows(cfg, meOutside ? [...page, meOutside] : page, viewerId);
    return {
      ...empty,
      final,
      total: rows.length,
      rows: built.slice(0, page.length),
      me: meOutside ? built[built.length - 1]! : null,
      updatedAt: (lockedAt ?? new Date()).toISOString(),
    };
  }

  async scopeName(scope: LeaderboardScope, scopeId: string | null): Promise<string> {
    if (scope === 'africa' || !scopeId) return scope === 'africa' ? 'Africa' : '';
    if (scope === 'chapter') {
      const [c] = await this.db.select({ name: chapters.name }).from(chapters).where(eq(chapters.id, scopeId)).limit(1);
      return c?.name ?? '';
    }
    const [c] = await this.db.select({ name: countries.name }).from(countries).where(eq(countries.code, scopeId)).limit(1);
    return c?.name ?? scopeId;
  }

  /** LeaderboardRow for standings: member, level and home chapter in three batched queries. */
  async rows(cfg: CompetitionSettings, standings: Standing[], viewerId: string | null): Promise<LeaderboardRow[]> {
    if (!standings.length) return [];
    const ids = standings.map((s) => s.userId);
    const [refs, extra] = await Promise.all([
      this.members.refs(ids),
      this.db
        .select({ userId: users.id, levelKey: memberStats.levelKey, total: memberStats.totalPoints, chapterId: chapters.id, chapterSlug: chapters.slug, chapterName: chapters.name })
        .from(users)
        .leftJoin(memberStats, eq(memberStats.userId, users.id))
        .leftJoin(memberProfiles, eq(memberProfiles.userId, users.id))
        .leftJoin(chapters, eq(chapters.id, memberProfiles.homeChapterId))
        .where(inArray(users.id, ids)),
    ]);
    const byId = new Map(extra.map((e) => [e.userId, e]));
    const out: LeaderboardRow[] = [];
    for (const s of standings) {
      const member = refs.get(s.userId);
      if (!member) continue;
      const x = byId.get(s.userId);
      const level = cfg.levels.find((l) => l.key === x?.levelKey) ?? levelFor(cfg.levels, x?.total ?? 0).current;
      out.push({
        rank: s.rank,
        member,
        points: s.points,
        tier: s.tier,
        level: { key: level.key, name: level.name },
        chapter: x?.chapterId ? { id: x.chapterId, slug: x.chapterSlug!, name: x.chapterName! } : null,
        isMe: s.userId === viewerId,
      });
    }
    return out;
  }

  /** A member's place on one board: rank, gaps, tier. */
  async summary(
    cfg: CompetitionSettings,
    userId: string,
    board: LeaderboardBoard,
    period: LeaderboardPeriod,
    scope: LeaderboardScope,
    scopeId: string | null,
  ): Promise<RankSummary> {
    const range = currentRange(period, cfg);
    const rows = cfg.enabled ? await this.live(board, range, scope, scopeId) : [];
    const idx = rows.findIndex((r) => r.userId === userId);
    const me = idx >= 0 ? rows[idx]! : null;
    const points = me ? me.points : await this.pointsOf(userId, board, range, scope, scopeId);
    let gapToTop10: number | null = null;
    if (rows.length) {
      if (me && me.rank <= 10) gapToTop10 = 0;
      else if (rows.length < 10) gapToTop10 = Math.max(0, 1 - points);
      else gapToTop10 = Math.max(0, rows[9]!.points - points + 1);
    }
    const gapToNext = me && idx > 0 ? rows[idx - 1]!.points - me.points + 1 : null;
    return { board, period, scope, points, rank: me?.rank ?? null, gapToTop10, gapToNext, tier: me?.tier ?? null };
  }

  /** Why a member is not on the boards (all done = eligible). */
  async eligibility(cfg: CompetitionSettings, userId: string): Promise<{ key: string; label: string; done: boolean }[]> {
    const e = cfg.eligibility;
    const r = await this.db.execute<{ created_at: string; email_verified_at: string | null; is_staff: boolean; status: string; pct: number }>(sql`
      select u.created_at, u.email_verified_at, ${teamSql('u')} as is_staff, u.status, ${profilePercentSql()} as pct
      from users u join member_profiles mp on mp.user_id = u.id where u.id = ${userId}::uuid`);
    const row = r.rows[0];
    if (!row) return [];
    if (e.excludeStaff && row.is_staff) return [{ key: 'staff', label: 'Team accounts show as “Team” and don’t rank', done: false }];
    const ageDays = Math.floor((Date.now() - new Date(row.created_at).getTime()) / 86_400_000);
    const items = [
      { key: 'account_age', label: `Account at least ${e.minAccountAgeDays} days old`, done: ageDays >= e.minAccountAgeDays },
      ...(e.requireEmailVerified ? [{ key: 'email_verified', label: 'Email address verified', done: !!row.email_verified_at }] : []),
      {
        key: 'profile',
        label: `Profile at least ${e.minProfilePercent}% complete (yours: ${Number(row.pct)}%)`,
        done: Number(row.pct) >= e.minProfilePercent,
      },
      { key: 'active', label: 'Account in good standing', done: row.status === 'active' },
    ];
    return items.every((i) => i.done) ? [] : items;
  }

  /** Chapter Cup table of a locked month. */
  async chapterCup(periodId: string): Promise<{ rank: number; chapter: ChapterRef; avgPoints: number; activeMembers: number }[]> {
    const rows = await this.db
      .select({ rank: chapterCupResults.rank, avg: chapterCupResults.avgPoints, active: chapterCupResults.activeMembers, id: chapters.id, slug: chapters.slug, name: chapters.name })
      .from(chapterCupResults)
      .innerJoin(chapters, eq(chapters.id, chapterCupResults.chapterId))
      .where(eq(chapterCupResults.periodId, periodId))
      .orderBy(chapterCupResults.rank);
    return rows.map((r) => ({ rank: r.rank, chapter: { id: r.id, slug: r.slug, name: r.name }, avgPoints: r.avg / 100, activeMembers: r.active }));
  }

  /** Who holds a month's Top Voice (after publish), else the locked Top Voice board leader. */
  async topVoiceOf(cfg: CompetitionSettings, periodId: string, periodKey: string): Promise<MemberRef | null> {
    if (!cfg.topVoice.enabled) return null;
    const [award] = await this.db
      .select({ userId: statusAwards.userId })
      .from(statusAwards)
      .where(and(eq(statusAwards.kind, 'top_voice'), eq(statusAwards.periodKey, periodKey), isNull(statusAwards.revokedAt)))
      .limit(1);
    const userId = award?.userId ?? (await this.locked(periodId, cfg.topVoice.board, 'africa', null))[0]?.userId;
    return userId ? this.members.ref(userId) : null;
  }

  /** Chapter refs by id. */
  async chapterRefs(ids: string[]): Promise<Map<string, ChapterRef>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = await this.db.select({ id: chapters.id, slug: chapters.slug, name: chapters.name }).from(chapters).where(inArray(chapters.id, unique));
    return new Map(rows.map((r) => [r.id, r]));
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type {
  AdminPointsAppealRow,
  CompetitionSettings,
  PointsAction,
  PointsAppealDecisionInput,
  PointsBoard,
  PointsEntryView,
  PointsHistory,
  PointsHistoryQuery,
} from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { comments, events, examAttempts, examCertificates, exams, pointAppeals, pointEntries } from '../db/schema.js';
import { Errors } from '../common/errors.js';
import { checkCursor, decodeCursor, paginate } from '../common/cursor.js';
import { MembersService } from '../core/members.service.js';
import { NotifyService } from '../core/notify.service.js';
import { SettingsService } from '../infra/settings.service.js';
import { tsKey } from '../moderation/util.js';
import { PointsService } from './points.service.js';

type EntryRow = typeof pointEntries.$inferSelect;
type AppealRow = typeof pointAppeals.$inferSelect;

/**
 * The points history members read (every point with its reason and a link to what earned it)
 * and appeals against reversals: one per reversal, within fairPlay.appealWindowDays.
 */
@Injectable()
export class PointsHistoryService {
  private readonly logger = new Logger('PointsHistory');

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly settings: SettingsService,
    private readonly points: PointsService,
    private readonly members: MembersService,
    private readonly notify: NotifyService,
  ) {}

  /** A member's ledger, newest first, keyset-paginated on (created_at, id). */
  async history(userId: string, q: PointsHistoryQuery): Promise<PointsHistory> {
    const cursor = decodeCursor<{ at: string; id: string }>(q.cursor);
    checkCursor(cursor, { at: 'date', id: 'uuid' });
    const conds: SQL[] = [eq(pointEntries.userId, userId)];
    if (q.board) conds.push(eq(pointEntries.board, q.board));
    if (cursor)
      conds.push(
        or(
          lt(pointEntries.createdAt, sql`${cursor.at}::timestamptz`),
          and(eq(pointEntries.createdAt, sql`${cursor.at}::timestamptz`), lt(pointEntries.id, cursor.id)),
        )!,
      );
    const rows = await this.db
      .select({ row: pointEntries, key: tsKey(pointEntries.createdAt) })
      .from(pointEntries)
      .where(and(...conds))
      .orderBy(desc(pointEntries.createdAt), desc(pointEntries.id))
      .limit(q.limit + 1);
    const { items, nextCursor } = paginate(rows, q.limit, (last) => ({ at: last.key, id: last.row.id }));
    return { items: await this.views(items.map((i) => i.row)), nextCursor };
  }

  /** PointsEntryView for ledger rows: links and appeal state in a few batched queries. */
  async views(rows: EntryRow[]): Promise<PointsEntryView[]> {
    if (!rows.length) return [];
    const cfg = await this.settings.get('competition');
    const [hrefs, appeals] = await Promise.all([
      this.hrefs(rows),
      this.db.select().from(pointAppeals).where(inArray(pointAppeals.entryId, rows.map((r) => r.id))),
    ]);
    const appealOf = new Map(appeals.map((a) => [a.entryId, a]));
    return rows.map((r) => this.view(r, cfg, hrefs.get(r.id) ?? null, appealOf.get(r.id) ?? null));
  }

  private view(r: EntryRow, cfg: CompetitionSettings, href: string | null, appeal: AppealRow | null): PointsEntryView {
    const reversal = !!r.reversalOf;
    return {
      id: r.id,
      action: r.action as PointsAction,
      board: r.board as PointsBoard,
      points: r.points,
      requested: r.requested,
      reason: r.reason,
      href,
      day: r.day,
      createdAt: r.createdAt.toISOString(),
      reversal,
      reversalReason: r.reversalReason,
      canAppeal: this.appealable(r, cfg) && !appeal,
      appeal: appeal ? { status: appeal.status as 'pending' | 'upheld' | 'overturned', note: appeal.note } : null,
    };
  }

  /** A reversal (taking points back, not a restore) inside the appeal window. */
  private appealable(r: EntryRow, cfg: CompetitionSettings): boolean {
    return (
      cfg.fairPlay.appealsEnabled &&
      !!r.reversalOf &&
      r.points < 0 &&
      Date.now() - r.createdAt.getTime() <= cfg.fairPlay.appealWindowDays * 86_400_000
    );
  }

  /** Where to open the thing that earned each entry (posts, comments, events, exams). */
  private async hrefs(rows: EntryRow[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const ids = (type: string[]) => [...new Set(rows.filter((r) => r.subjectId && type.includes(r.subjectType ?? '')).map((r) => r.subjectId!))].filter(isUuidLike);
    const [commentRows, eventRows, examRows, attemptRows, certRows] = await Promise.all([
      ids(['comment']).length ? this.db.select({ id: comments.id, postId: comments.postId }).from(comments).where(inArray(comments.id, ids(['comment']))) : [],
      ids(['event']).length ? this.db.select({ id: events.id, slug: events.slug }).from(events).where(inArray(events.id, ids(['event']))) : [],
      ids(['exam']).length ? this.db.select({ id: exams.id, slug: exams.slug }).from(exams).where(inArray(exams.id, ids(['exam']))) : [],
      ids(['exam_attempt']).length
        ? this.db.select({ id: examAttempts.id, slug: exams.slug }).from(examAttempts).innerJoin(exams, eq(exams.id, examAttempts.examId)).where(inArray(examAttempts.id, ids(['exam_attempt'])))
        : [],
      ids(['certificate', 'exam_certificate']).length
        ? this.db
            .select({ id: examCertificates.id, slug: exams.slug })
            .from(examCertificates)
            .innerJoin(exams, eq(exams.id, examCertificates.examId))
            .where(inArray(examCertificates.id, ids(['certificate', 'exam_certificate'])))
        : [],
    ]);
    const comment = new Map(commentRows.map((c) => [c.id, c.postId]));
    const slug = new Map([...eventRows, ...examRows, ...attemptRows, ...certRows].map((e) => [e.id, e.slug]));
    for (const r of rows) {
      const id = r.subjectId;
      if (!id) continue;
      if (r.subjectType === 'post') out.set(r.id, `/posts/${id}`);
      else if (r.subjectType === 'comment' && comment.has(id)) out.set(r.id, `/posts/${comment.get(id)}#comment-${id}`);
      else if (r.subjectType === 'event' && slug.has(id)) out.set(r.id, `/events/${slug.get(id)}`);
      else if (['exam', 'exam_attempt', 'certificate', 'exam_certificate'].includes(r.subjectType ?? '') && slug.has(id)) out.set(r.id, `/exams/${slug.get(id)}`);
    }
    return out;
  }

  /* ------------------------------------------------------------------ appeals */

  /** POST /competition/history/:entryId/appeal */
  async appeal(userId: string, entryId: string, statement: string): Promise<PointsEntryView> {
    const cfg = await this.settings.get('competition');
    const [entry] = await this.db.select().from(pointEntries).where(and(eq(pointEntries.id, entryId), eq(pointEntries.userId, userId))).limit(1);
    if (!entry) throw Errors.notFound('That entry');
    if (!cfg.fairPlay.appealsEnabled) throw Errors.forbidden('Appeals are closed at the moment');
    if (!entry.reversalOf || entry.points >= 0) throw Errors.badRequest('Only points that were taken back can be appealed');
    if (!this.appealable(entry, cfg)) throw Errors.badRequest(`Appeals must be made within ${cfg.fairPlay.appealWindowDays} days`);
    const [row] = await this.db.insert(pointAppeals).values({ entryId, userId, statement }).onConflictDoNothing().returning();
    if (!row) throw Errors.conflict('You have already appealed this');
    return (await this.views([entry]))[0]!;
  }

  async adminAppeals(status?: 'pending' | 'upheld' | 'overturned'): Promise<AdminPointsAppealRow[]> {
    const rows = await this.db
      .select({ appeal: pointAppeals, entry: pointEntries })
      .from(pointAppeals)
      .innerJoin(pointEntries, eq(pointEntries.id, pointAppeals.entryId))
      .where(status ? eq(pointAppeals.status, status) : undefined)
      .orderBy(status === 'pending' ? pointAppeals.createdAt : desc(pointAppeals.createdAt))
      .limit(200);
    const [views, refs] = await Promise.all([this.views(rows.map((r) => r.entry)), this.members.refs(rows.map((r) => r.appeal.userId))]);
    return rows.flatMap((r, i) => {
      const member = refs.get(r.appeal.userId);
      if (!member) return [];
      return [
        {
          id: r.appeal.id,
          member,
          entry: views[i]!,
          statement: r.appeal.statement,
          status: r.appeal.status as AdminPointsAppealRow['status'],
          note: r.appeal.note,
          createdAt: r.appeal.createdAt.toISOString(),
          decidedAt: r.appeal.decidedAt?.toISOString() ?? null,
        },
      ];
    });
  }

  async pendingAppeals(): Promise<number> {
    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(pointAppeals)
      .where(eq(pointAppeals.status, 'pending'))) as [{ n: number }];
    return n;
  }

  /** Decide an appeal: upheld puts the points back (PointsService.restore). The member is told either way. */
  async decide(appealId: string, input: PointsAppealDecisionInput, actorId: string): Promise<AppealRow> {
    const [row] = await this.db
      .update(pointAppeals)
      .set({ status: input.status, note: input.note ?? null, decidedBy: actorId, decidedAt: new Date() })
      .where(and(eq(pointAppeals.id, appealId), eq(pointAppeals.status, 'pending')))
      .returning();
    if (!row) {
      const [exists] = await this.db.select({ id: pointAppeals.id }).from(pointAppeals).where(eq(pointAppeals.id, appealId)).limit(1);
      throw exists ? Errors.conflict('This appeal was already decided') : Errors.notFound('That appeal');
    }
    let restored = 0;
    if (input.status === 'upheld') restored = await this.points.restore(row.entryId, actorId);
    try {
      await this.notify.notify({
        userId: row.userId,
        type: 'points_appeal_decided',
        objectType: 'point_appeal',
        objectId: row.id,
        segments:
          input.status === 'upheld'
            ? [{ text: 'Your appeal was upheld: ', strong: false }, { text: `${restored} MP`, strong: true }, { text: ' were put back.', strong: false }]
            : [{ text: 'Your points appeal was reviewed and the reversal stands.', strong: false }],
        href: '/points',
        icon: input.status === 'upheld' ? 'check' : 'alert',
        dedupeKey: `points-appeal:${row.id}`,
      });
    } catch (err) {
      this.logger.warn(`Could not notify appeal ${row.id}: ${(err as Error).message}`);
    }
    return row;
  }
}

function isUuidLike(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

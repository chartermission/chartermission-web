import { teamSql } from './team.js';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { eq, sql } from 'drizzle-orm';
import type { MyHomeChapter } from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import { chapters, memberProfiles, users } from '../db/schema.js';
import { Errors } from '../common/errors.js';
import { AuditService } from '../infra/audit.service.js';
import { PointsService } from './points.service.js';

const DAY_MS = 86_400_000;

/**
 * The one chapter a member ranks in (chapter board, Chapter Cup). Choosing it also follows the
 * chapter. Members may change it once every homeChapter.changeCooldownDays (the first choice is
 * free); staff can override from the console. Points already earned keep the chapter they were
 * earned under (point_entries.chapter_id is a snapshot).
 */
@Injectable()
export class HomeChapterService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly points: PointsService,
    private readonly audit: AuditService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private async row(userId: string) {
    const [row] = await this.db
      .select({
        isStaff: sql<boolean>`${teamSql('users')}`,
        chapterId: memberProfiles.homeChapterId,
        setAt: memberProfiles.homeChapterSetAt,
        slug: chapters.slug,
        name: chapters.name,
      })
      .from(users)
      .innerJoin(memberProfiles, eq(memberProfiles.userId, users.id))
      .leftJoin(chapters, eq(chapters.id, memberProfiles.homeChapterId))
      .where(eq(users.id, userId))
      .limit(1);
    return row ?? null;
  }

  async get(userId: string): Promise<MyHomeChapter> {
    const row = await this.row(userId);
    if (!row) throw Errors.notFound('Member');
    const cfg = await this.points.config();
    const homeChapter = row.chapterId && row.slug && row.name ? { id: row.chapterId, slug: row.slug, name: row.name } : null;
    let canChangeAt: string | null = null;
    if (homeChapter && row.setAt && cfg.homeChapter.changeCooldownDays > 0) {
      const at = new Date(row.setAt.getTime() + cfg.homeChapter.changeCooldownDays * DAY_MS);
      if (at.getTime() > Date.now()) canChangeAt = at.toISOString();
    }
    // Team accounts never rank, so they are never asked.
    const required = cfg.enabled && cfg.homeChapter.required && !homeChapter && !row.isStaff;
    return { homeChapter, required, canChangeAt };
  }

  /** PUT /me/home-chapter */
  async choose(userId: string, chapterId: string): Promise<MyHomeChapter> {
    const current = await this.get(userId);
    const chapter = await this.activeChapter(chapterId);
    if (current.homeChapter?.id === chapter.id) {
      await this.follow(userId, chapter.id, false);
      return current;
    }
    if (current.homeChapter && current.canChangeAt) {
      const when = new Date(current.canChangeAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
      throw Errors.conflict(`You changed your home chapter recently. You can change it again on ${when}.`);
    }
    // Following first: a member barred from the chapter can't make it their home.
    await this.follow(userId, chapter.id, false);
    await this.db.update(memberProfiles).set({ homeChapterId: chapter.id, homeChapterSetAt: new Date() }).where(eq(memberProfiles.userId, userId));
    return this.get(userId);
  }

  /** PUT /admin/competition/members/:userId/home-chapter: no cooldown, audit logged. */
  async override(actorId: string, userId: string, chapterId: string, ip?: string): Promise<MyHomeChapter> {
    const before = await this.get(userId);
    const chapter = await this.activeChapter(chapterId);
    await this.follow(userId, chapter.id, true);
    await this.db.update(memberProfiles).set({ homeChapterId: chapter.id, homeChapterSetAt: new Date() }).where(eq(memberProfiles.userId, userId));
    const after = await this.get(userId);
    await this.audit.record({
      actorId,
      action: 'competition.home_chapter.set',
      targetType: 'user',
      targetId: userId,
      before: { homeChapter: before.homeChapter },
      after: { homeChapter: after.homeChapter },
      ip,
    });
    return after;
  }

  private async activeChapter(chapterId: string) {
    const [chapter] = await this.db.select({ id: chapters.id, status: chapters.status }).from(chapters).where(eq(chapters.id, chapterId)).limit(1);
    if (!chapter || chapter.status !== 'active') throw Errors.validation({ chapterId: 'Choose an active chapter' });
    return chapter;
  }

  /** The existing follow logic (bans, follow.created). A staff override still sets the home chapter if following fails. */
  private async follow(userId: string, chapterId: string, lenient: boolean) {
    // Imported lazily: the profiles module depends (indirectly) on this global module.
    const { FollowsService } = await import('../profiles/follows.service.js');
    const follows = this.moduleRef.get(FollowsService, { strict: false });
    try {
      await follows.follow(userId, { targetType: 'chapter', targetId: chapterId });
    } catch (err) {
      if (!lenient) throw err;
    }
  }
}

import { teamSql } from './team.js';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, isNotNull, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import type { CompetitionSettings, RuledAction } from '@chartermission/contracts';
import { InjectDb, type Db } from '../db/db.module.js';
import {
  ambassadorLeads,
  comments,
  eventRegistrations,
  eventSpeakers,
  events,
  exams,
  memberProfiles,
  memberStats,
  moderationActions,
  pointEntries,
  polls,
  postAttachments,
  posts,
  referrals,
  users,
} from '../db/schema.js';
import { EventsService } from '../infra/events.service.js';
import { QueueService } from '../infra/queue.service.js';
import { NotifyService } from '../core/notify.service.js';
import { PointsService, type AwardInput, type AwardResult } from './points.service.js';

const NONE: AwardResult = { granted: 0, requested: 0, entryId: null };
const HOST_SWEEP_JOB = 'competition-event-hosts';
const HOST_SWEEP_EVERY_MS = 15 * 60_000;
/** Events that ended longer ago than this are no longer checked for host points. */
const HOST_SWEEP_LOOKBACK_DAYS = 30;
/** The automatic certificate post (exams/exam-certificates.service.ts share()): the certificate already scores. */
const CERTIFICATE_POST = /^I passed “[^”\n]*” on Charter Mission/;

/* ------------------------------------------------------------------ helpers shared with other modules */

/** Live (not reversed) entries of `action` for the member whose key is `baseKey` or `baseKey#n`. */
function repeatableKeySql(baseKey: string): SQL {
  return or(eq(pointEntries.dedupeKey, baseKey), like(pointEntries.dedupeKey, `${baseKey}#%`))!;
}

/**
 * Awards for things that can be undone and done again (registering, attending, the accepted answer):
 * at most one live entry per `baseKey`. After a reversal the next award uses `baseKey#2`, `#3`…, so
 * toggling never nets more than one award, and a genuine redo (a host un-marking by mistake) is paid.
 */
export async function awardRepeatable(
  db: Db,
  points: PointsService,
  userId: string,
  action: RuledAction,
  baseKey: string,
  input: Omit<AwardInput, 'dedupeKey'>,
): Promise<AwardResult> {
  const rows = await db
    .select({ reversedAt: pointEntries.reversedAt })
    .from(pointEntries)
    .where(and(eq(pointEntries.userId, userId), eq(pointEntries.action, action), isNull(pointEntries.reversalOf), repeatableKeySql(baseKey)));
  if (rows.some((r) => !r.reversedAt)) return NONE;
  return points.award(userId, action, { ...input, dedupeKey: rows.length ? `${baseKey}#${rows.length + 1}` : baseKey });
}

/** Take back the live entry awarded through awardRepeatable (if any). */
export async function reverseRepeatable(db: Db, points: PointsService, userId: string, action: RuledAction, baseKey: string, reason: string): Promise<number> {
  return reverseWhere(db, points, [eq(pointEntries.userId, userId), eq(pointEntries.action, action), repeatableKeySql(baseKey)], reason);
}

/** Points the member holds right now for `baseKey` (0 when nothing scored or it was reversed). */
export async function livePoints(db: Db, userId: string, action: RuledAction, baseKey: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`coalesce(sum(${pointEntries.points}), 0)::int` })
    .from(pointEntries)
    .where(and(eq(pointEntries.userId, userId), eq(pointEntries.action, action), isNull(pointEntries.reversalOf), isNull(pointEntries.reversedAt), repeatableKeySql(baseKey)));
  return row?.n ?? 0;
}

async function reverseWhere(db: Db, points: PointsService, conds: SQL[], reason: string): Promise<number> {
  const live = await db
    .select({ id: pointEntries.id })
    .from(pointEntries)
    .where(and(isNull(pointEntries.reversalOf), isNull(pointEntries.reversedAt), ...conds));
  let removed = 0;
  for (const r of live) removed += await points.reverse({ entryId: r.id }, reason);
  return removed;
}

export type CheckInMode = 'join' | 'here';

/**
 * Self check-in for an event (settings.attendance): online → Join click, in person → "I'm here",
 * hybrid → either. The window runs from opensMinutesBefore the start to closesMinutesAfter the end.
 */
export function checkInRules(
  row: { format: string; startsAt: Date; endsAt: Date },
  cfg: Pick<CompetitionSettings, 'attendance'>,
): { mode: CheckInMode | null; joinChecksIn: boolean; opensAt: Date; closesAt: Date } {
  const a = cfg.attendance;
  const join = row.format !== 'in_person' && a.onlineJoinClick;
  const here = row.format !== 'online' && a.inPersonSelfCheckIn;
  return {
    mode: here ? 'here' : join ? 'join' : null,
    joinChecksIn: join,
    opensAt: new Date(row.startsAt.getTime() - a.opensMinutesBefore * 60_000),
    closesAt: new Date(row.endsAt.getTime() + a.closesMinutesAfter * 60_000),
  };
}

/** EventViewerState.checkIn for the event page. */
export function checkInState(
  row: { format: string; startsAt: Date; endsAt: Date; status: string; cancelledAt: Date | null; registrationMode: string },
  viewerStatus: string | null,
  cfg: Pick<CompetitionSettings, 'attendance'>,
  now = new Date(),
): { open: boolean; mode: CheckInMode | null; joinChecksIn: boolean } {
  const r = checkInRules(row, cfg);
  const seat = viewerStatus === 'registered' || viewerStatus === 'attended';
  const live = row.status === 'published' && !row.cancelledAt && row.registrationMode === 'internal';
  const inWindow = now.getTime() >= r.opensAt.getTime() && now.getTime() <= r.closesAt.getTime();
  return { open: seat && live && inWindow && (r.mode !== null || r.joinChecksIn), mode: r.mode, joinChecksIn: r.joinChecksIn };
}

/* ------------------------------------------------------------------ the listeners */

/**
 * Turns real activity into points (CM-MP-002 "How you earn"). Every award goes through
 * PointsService (cap, per-day limits, staff, dedupe keys), so handlers are idempotent and safe to
 * retry. Removals take points back when quality.reverseOnRemoval is on.
 *
 * Dedupe keys: post:<id>, comment:<id>, react:<postId>:<reactorId>, helpful:<commentId>,
 * register:<eventId>, attend:<eventId>, host:<eventId>, cert:<examId>, invite:<inviteeId>,
 * invite-active:<inviteeId> (#n suffixes: see awardRepeatable).
 */
@Injectable()
export class EarningEvents implements OnModuleInit {
  private readonly logger = new Logger('Earning');

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly points: PointsService,
    private readonly events: EventsService,
    private readonly queue: QueueService,
    private readonly notify: NotifyService,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    const ev = this.events;
    ev.on('post.created', (e) => this.safe(e.type, () => this.onPost(e.postId)));
    ev.on('comment.created', (e) => this.safe(e.type, () => this.onComment(e.commentId)));
    ev.on('reaction.created', (e) => this.safe(e.type, async () => e.targetType === 'post' && this.onReaction(e.targetId, e.userId)));
    ev.on('reaction.removed', (e) => this.safe(e.type, async () => e.targetType === 'post' && this.onReactionRemoved(e.targetId, e.userId)));
    ev.on('answer.accepted', (e) => this.safe(e.type, () => this.syncHelpful(e.postId)));
    ev.on('answer.cleared', (e) => this.safe(e.type, () => this.syncHelpful(e.postId)));
    ev.on('post.deleted', (e) => this.safe(e.type, () => this.onPostRemoved(e.postId, 'Post deleted')));
    ev.on('comment.deleted', (e) => this.safe(e.type, () => this.onCommentRemoved(e.commentId, e.postId, 'Comment deleted')));
    ev.on('moderation.actioned', (e) => this.safe(e.type, () => this.onModeration(e.actionId)));
    ev.on('chapter.post_reviewed', (e) => this.safe(e.type, async () => e.action === 'remove' && this.onPostRemoved(e.postId, 'Removed from the chapter')));
    ev.on('user.verified', (e) => this.safe(e.type, () => this.onVerified(e.userId)));
    ev.on('profile.updated', (e) => this.safe(e.type, () => this.checkActivation(e.userId, e.percent)));
    ev.on('event.registration_cancelled', (e) => this.safe(e.type, () => this.onRegistrationCancelled(e.eventId, e.userId)));
    ev.on('event.attendance_changed', (e) => this.safe(e.type, () => this.onAttendance(e.eventId, e.userId, e.attended)));
    ev.on('exam.certificate_issued', (e) => this.safe(e.type, () => this.onCertificate(e.examId, e.userId)));

    // Registrations travel as the Events module's own messages (events/event-messages.service.ts).
    this.queue.process('events', async (name, data: { eventId?: string; userId?: string }) => {
      if (name === 'evt.registered' && data.eventId && data.userId) {
        const { eventId, userId } = data;
        await this.safe(name, () => this.onRegistered(eventId, userId));
      }
    });
    this.queue.process('maintenance', async (name) => {
      if (name === HOST_SWEEP_JOB) await this.safe(name, () => this.sweepHosts());
    });
    void this.queue.every('maintenance', HOST_SWEEP_JOB, HOST_SWEEP_EVERY_MS).catch((err: unknown) => this.logger.warn(`Could not schedule ${HOST_SWEEP_JOB}: ${String(err)}`));
  }

  /**
   * Points never break the action that earned them. Not rethrown: a retry would re-run every other
   * handler of the same job (notifications); the host sweep and later activity catch up instead.
   */
  private async safe(what: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      this.logger.warn(`${what}: ${(err as Error).message}`);
    }
  }

  private config() {
    return this.points.config();
  }

  /** Award, then see whether the member is now due the ambassador invitation. */
  private async award(userId: string, action: RuledAction, input: AwardInput): Promise<AwardResult> {
    const r = await this.points.award(userId, action, input);
    if (r.granted > 0) await this.maybeInviteAmbassador(userId);
    return r;
  }

  private async awardAgain(userId: string, action: RuledAction, baseKey: string, input: Omit<AwardInput, 'dedupeKey'>) {
    const r = await awardRepeatable(this.db, this.points, userId, action, baseKey, input);
    if (r.granted > 0) await this.maybeInviteAmbassador(userId);
    return r;
  }

  /* ---------------- posts, comments, reactions, answers ---------------- */

  private async livePost(postId: string) {
    const [post] = await this.db.select().from(posts).where(eq(posts.id, postId)).limit(1);
    if (!post || post.deletedAt || post.status !== 'published' || post.moderationState !== 'visible') return null;
    return post;
  }

  /** A post scores for its human author: not reposts, page posts, announcements or the certificate post. */
  private async onPost(postId: string) {
    const post = await this.livePost(postId);
    if (!post || post.pageId) return;
    if (!post.repostOfId && post.kind !== 'announcement' && !(post.type === 'celebration' && CERTIFICATE_POST.test(post.body))) {
      const cfg = await this.config();
      if (post.body.trim().length >= cfg.quality.postMinChars || (await this.hasMedia(post.id))) {
        await this.award(post.authorId, 'post', { dedupeKey: `post:${post.id}`, reason: 'Published a post', subjectType: 'post', subjectId: post.id });
      }
    }
    await this.checkActivation(post.authorId);
  }

  private async hasMedia(postId: string): Promise<boolean> {
    const [a] = await this.db.select({ id: postAttachments.fileId }).from(postAttachments).where(eq(postAttachments.postId, postId)).limit(1);
    if (a) return true;
    const [p] = await this.db.select({ id: polls.id }).from(polls).where(eq(polls.postId, postId)).limit(1);
    return !!p;
  }

  private async onComment(commentId: string) {
    const [c] = await this.db.select().from(comments).where(eq(comments.id, commentId)).limit(1);
    if (!c || c.deletedAt || c.moderationState !== 'visible') return;
    const post = await this.livePost(c.postId);
    if (!post) return;
    const cfg = await this.config();
    if (cfg.quality.ignoreOwnPostComments && post.authorId === c.authorId) return;
    if (c.body.trim().length < cfg.quality.commentMinChars) return;
    await this.award(c.authorId, 'comment', { dedupeKey: `comment:${c.id}`, reason: 'Commented on a post', subjectType: 'comment', subjectId: c.id });
  }

  /** The post's author earns when someone else reacts (once per reactor, and a per-day limit per reactor). */
  private async onReaction(postId: string, reactorId: string) {
    const post = await this.livePost(postId);
    if (!post || post.pageId || post.repostOfId || post.kind === 'announcement' || post.authorId === reactorId) return;
    const cfg = await this.config();
    const day = await this.points.today();
    const [{ n }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(pointEntries)
      .where(
        and(
          eq(pointEntries.userId, post.authorId),
          eq(pointEntries.action, 'reaction_received'),
          eq(pointEntries.day, day),
          isNull(pointEntries.reversalOf),
          isNull(pointEntries.reversedAt),
          or(like(pointEntries.dedupeKey, `react:%:${reactorId}`), like(pointEntries.dedupeKey, `react:%:${reactorId}#%`)),
        ),
      )) as [{ n: number }];
    if (n >= cfg.quality.maxReactionPointsFromOneMemberPerDay) return;
    const input = { reason: 'Reaction on your post', subjectType: 'post', subjectId: post.id };
    const key = `react:${post.id}:${reactorId}`;
    if (cfg.quality.distinctReactorsOnly) await this.award(post.authorId, 'reaction_received', { ...input, dedupeKey: key });
    else await this.awardAgain(post.authorId, 'reaction_received', key, input);
  }

  /** With distinctReactorsOnly the point stays (it can't be earned again); otherwise it goes back. */
  private async onReactionRemoved(postId: string, reactorId: string) {
    const cfg = await this.config();
    if (cfg.quality.distinctReactorsOnly) return;
    const [post] = await this.db.select({ authorId: posts.authorId }).from(posts).where(eq(posts.id, postId)).limit(1);
    if (post) await reverseRepeatable(this.db, this.points, post.authorId, 'reaction_received', `react:${postId}:${reactorId}`, 'Reaction removed');
  }

  /**
   * One question pays one helpful answer at a time: the currently accepted answer (if it is still
   * visible and not the asker's own) holds the points; any other answer's points go back.
   */
  private async syncHelpful(postId: string) {
    const post = await this.livePost(postId);
    let current: { id: string; authorId: string } | null = null;
    if (post?.type === 'question' && post.acceptedCommentId) {
      const [c] = await this.db.select().from(comments).where(eq(comments.id, post.acceptedCommentId)).limit(1);
      if (c && !c.deletedAt && c.moderationState === 'visible' && c.postId === postId && c.authorId !== post.authorId) current = { id: c.id, authorId: c.authorId };
    }
    const conds: SQL[] = [eq(pointEntries.action, 'helpful_answer'), eq(pointEntries.subjectType, 'post'), eq(pointEntries.subjectId, postId)];
    if (current) conds.push(sql`not (${repeatableKeySql(`helpful:${current.id}`)})`);
    await reverseWhere(this.db, this.points, conds, current ? 'Another answer was chosen' : 'No longer the accepted answer');
    if (current) {
      await this.awardAgain(current.authorId, 'helpful_answer', `helpful:${current.id}`, { reason: 'Your answer was chosen as the best', subjectType: 'post', subjectId: postId });
    }
  }

  /** The post's own points, the reactions it earned and the helpful answers under it. */
  private async onPostRemoved(postId: string, reason: string) {
    const cfg = await this.config();
    if (!cfg.quality.reverseOnRemoval) return;
    await this.points.reverse({ subjectType: 'post', subjectId: postId }, reason);
  }

  private async onCommentRemoved(commentId: string, postId: string, reason: string) {
    const cfg = await this.config();
    if (cfg.quality.reverseOnRemoval) await this.points.reverse({ action: 'comment', subjectType: 'comment', subjectId: commentId }, reason);
    await this.syncHelpful(postId);
  }

  /** A moderator removed a post or comment (hiding is temporary and keeps the points). */
  private async onModeration(actionId: string) {
    const [a] = await this.db.select().from(moderationActions).where(eq(moderationActions.id, actionId)).limit(1);
    if (!a || a.action !== 'remove') return;
    if (a.targetType === 'post') await this.onPostRemoved(a.targetId, 'Removed by a moderator');
    if (a.targetType === 'comment') {
      const [c] = await this.db.select({ postId: comments.postId }).from(comments).where(eq(comments.id, a.targetId)).limit(1);
      if (c) await this.onCommentRemoved(a.targetId, c.postId, 'Removed by a moderator');
    }
  }

  /* ---------------- events ---------------- */

  private async event(eventId: string) {
    const [row] = await this.db.select().from(events).where(eq(events.id, eventId)).limit(1);
    return row ?? null;
  }

  private async registration(eventId: string, userId: string) {
    const [reg] = await this.db
      .select()
      .from(eventRegistrations)
      .where(and(eq(eventRegistrations.eventId, eventId), eq(eventRegistrations.userId, userId)))
      .limit(1);
    return reg ?? null;
  }

  /** A seat or a waitlist place (the event's host registering for their own event earns nothing). */
  private async onRegistered(eventId: string, userId: string) {
    const ev = await this.event(eventId);
    const reg = await this.registration(eventId, userId);
    if (!ev || ev.status !== 'published' || ev.hostMemberId === userId || !reg || reg.status === 'cancelled') return;
    await this.awardAgain(userId, 'event_register', `register:${eventId}`, { reason: `Registered for “${ev.title}”`, subjectType: 'event', subjectId: eventId });
  }

  private async onRegistrationCancelled(eventId: string, userId: string) {
    const reg = await this.registration(eventId, userId);
    if (reg && reg.status !== 'cancelled') return; // registered again since
    await reverseRepeatable(this.db, this.points, userId, 'event_register', `register:${eventId}`, 'Registration cancelled');
  }

  private async onAttendance(eventId: string, userId: string, attended: boolean) {
    const ev = await this.event(eventId);
    const reg = await this.registration(eventId, userId);
    if (!ev) return;
    const now = reg?.status === 'attended';
    if (attended && now) {
      await this.awardAgain(userId, 'event_attend', `attend:${eventId}`, { reason: `Attended “${ev.title}”`, subjectType: 'event', subjectId: eventId });
    } else if (!attended && !now) {
      await reverseRepeatable(this.db, this.points, userId, 'event_attend', `attend:${eventId}`, 'Attendance un-marked by the host');
    }
    await this.checkHost(eventId);
  }

  /**
   * The host (a member host) and speakers linked to a member earn once when a published event has
   * ended with at least one attendee other than themselves.
   */
  async checkHost(eventId: string): Promise<void> {
    const ev = await this.event(eventId);
    if (!ev || (ev.status !== 'published' && ev.status !== 'archived') || ev.cancelledAt || ev.endsAt.getTime() > Date.now()) return;
    const speakers = await this.db.select({ memberId: eventSpeakers.memberId }).from(eventSpeakers).where(and(eq(eventSpeakers.eventId, eventId), isNotNull(eventSpeakers.memberId)));
    const hosts = new Set<string>(speakers.map((s) => s.memberId!));
    if (ev.hostType === 'member' && ev.hostMemberId) hosts.add(ev.hostMemberId);
    if (!hosts.size) return;
    const attendees = await this.db
      .select({ userId: eventRegistrations.userId })
      .from(eventRegistrations)
      .where(and(eq(eventRegistrations.eventId, eventId), eq(eventRegistrations.status, 'attended')));
    for (const uid of hosts) {
      if (!attendees.some((a) => a.userId !== uid && !hosts.has(a.userId))) continue;
      await this.award(uid, 'event_host', { dedupeKey: `host:${eventId}`, reason: `Hosted “${ev.title}”`, subjectType: 'event', subjectId: eventId });
    }
  }

  /** Repeating job: events that ended recently with attendees and haven't paid their host yet. */
  async sweepHosts(): Promise<number> {
    const rows = await this.db.execute<{ id: string }>(sql`
      select e.id from ${events} e
      where e.status in ('published', 'archived') and e.cancelled_at is null
        and e.ends_at <= now() and e.ends_at > now() - make_interval(days => ${HOST_SWEEP_LOOKBACK_DAYS})
        and (e.host_member_id is not null or exists (select 1 from ${eventSpeakers} s where s.event_id = e.id and s.member_id is not null))
        and exists (select 1 from ${eventRegistrations} r where r.event_id = e.id and r.status = 'attended')
        and not exists (select 1 from ${pointEntries} p where p.action = 'event_host' and p.dedupe_key = 'host:' || e.id::text)`);
    for (const r of rows.rows) await this.checkHost(r.id);
    return rows.rows.length;
  }

  /* ---------------- learning ---------------- */

  private async onCertificate(examId: string, userId: string) {
    const [exam] = await this.db.select({ title: exams.title }).from(exams).where(eq(exams.id, examId)).limit(1);
    if (!exam) return;
    await this.award(userId, 'certificate', { dedupeKey: `cert:${examId}`, reason: `Earned a certificate: ${exam.title}`, subjectType: 'exam', subjectId: examId });
  }

  /**
   * TODO(Charter Center API): call when Charter Center reports a lesson or course completion. The
   * rules exist (lesson_complete, course_complete) but are off by default until that API is live.
   */
  async awardLearning(userId: string, kind: 'lesson_complete' | 'course_complete', courseId: string, lessonId?: string): Promise<AwardResult> {
    const lesson = kind === 'lesson_complete';
    if (lesson && !lessonId) return NONE;
    return this.award(userId, kind, {
      dedupeKey: lesson ? `lesson:${courseId}:${lessonId}` : `course:${courseId}`,
      reason: lesson ? 'Completed a lesson' : 'Completed a course',
      subjectType: 'course',
      subjectId: courseId,
    });
  }

  /* ---------------- invitations ---------------- */

  /** The invitee confirmed their email: the inviter's first award (self-referrals and staff excluded). */
  private async onVerified(inviteeId: string) {
    const [ref] = await this.db.select().from(referrals).where(eq(referrals.inviteeId, inviteeId)).limit(1);
    if (!ref || ref.inviterId === inviteeId) return;
    const [invitee] = await this.db
      .select({ isStaff: sql<boolean>`${teamSql('users')}`, name: memberProfiles.displayName })
      .from(users)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, users.id))
      .where(eq(users.id, inviteeId))
      .limit(1);
    if (!invitee || invitee.isStaff) return;
    await this.award(ref.inviterId, 'invite_signup', {
      dedupeKey: `invite:${inviteeId}`,
      reason: `${invitee.name ?? 'A member'} joined through your invitation`,
      subjectType: 'member',
      subjectId: inviteeId,
    });
    await this.checkActivation(inviteeId);
  }

  /**
   * settings.activation: an invited member with a verified email, their first post and a profile
   * complete enough counts as activated (referrals.activated_at) and the inviter earns again.
   */
  async checkActivation(inviteeId: string, knownPercent?: number): Promise<boolean> {
    const [ref] = await this.db.select().from(referrals).where(and(eq(referrals.inviteeId, inviteeId), isNull(referrals.activatedAt))).limit(1);
    if (!ref || ref.inviterId === inviteeId) return false;
    const cfg = await this.config();
    const [u] = await this.db
      .select({ status: users.status, isStaff: sql<boolean>`${teamSql('users')}`, verifiedAt: users.emailVerifiedAt, name: memberProfiles.displayName })
      .from(users)
      .leftJoin(memberProfiles, eq(memberProfiles.userId, users.id))
      .where(eq(users.id, inviteeId))
      .limit(1);
    if (!u || u.status !== 'active' || u.isStaff) return false;
    if (cfg.activation.requireEmailVerified && !u.verifiedAt) return false;
    if (cfg.activation.requireFirstPost) {
      const [p] = await this.db
        .select({ id: posts.id })
        .from(posts)
        .where(
          and(
            eq(posts.authorId, inviteeId),
            eq(posts.status, 'published'),
            eq(posts.moderationState, 'visible'),
            isNull(posts.deletedAt),
            isNull(posts.repostOfId),
            isNull(posts.pageId),
          ),
        )
        .limit(1);
      if (!p) return false;
    }
    const percent = knownPercent ?? (await this.profilePercent(inviteeId));
    if (percent < cfg.activation.minProfilePercent) return false;
    const [claimed] = await this.db
      .update(referrals)
      .set({ activatedAt: new Date() })
      .where(and(eq(referrals.id, ref.id), isNull(referrals.activatedAt)))
      .returning({ id: referrals.id });
    if (!claimed) return false;
    await this.points.award(ref.inviterId, 'invite_activated', {
      dedupeKey: `invite-active:${inviteeId}`,
      reason: `${u.name ?? 'A member you invited'} is now active`,
      subjectType: 'member',
      subjectId: inviteeId,
    });
    // Activated invitees count towards the ambassador invitation even when no points were granted.
    await this.maybeInviteAmbassador(ref.inviterId);
    return true;
  }

  /** The member's profile completeness, exactly as their profile shows it (profiles.service.ts completeness()). */
  private async profilePercent(userId: string): Promise<number> {
    // Imported lazily: the profiles module depends (indirectly) on this global module.
    const { ProfilesService } = await import('../profiles/profiles.service.js');
    const profiles = this.moduleRef.get(ProfilesService, { strict: false });
    return (await profiles.own(userId)).completeness.percent;
  }

  /* ---------------- the Founding Ambassador invitation ---------------- */

  /**
   * settings.ambassadorInvite: on reaching the level (Champion) or the number of activated
   * invitees, invite the member once to apply through the Ambassadors section, unless they are
   * already in the Ambassador pipeline or on the team.
   */
  async maybeInviteAmbassador(userId: string): Promise<boolean> {
    const cfg = await this.config();
    const ai = cfg.ambassadorInvite;
    if (!cfg.enabled || !ai.enabled) return false;
    const [stats] = await this.db.select().from(memberStats).where(eq(memberStats.userId, userId)).limit(1);
    if (stats?.ambassadorInvitedAt) return false;
    const level = cfg.levels.find((l) => l.key === ai.levelKey);
    const byLevel = !!level && (stats?.totalPoints ?? 0) >= level.minPoints;
    let byInvitees = false;
    if (!byLevel) {
      const [{ n }] = (await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(referrals)
        .where(and(eq(referrals.inviterId, userId), isNotNull(referrals.activatedAt)))) as [{ n: number }];
      byInvitees = n >= ai.activatedInvitees;
    }
    if (!byLevel && !byInvitees) return false;
    const [u] = await this.db.select({ status: users.status, isStaff: sql<boolean>`${teamSql('users')}`, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
    if (!u || u.status !== 'active' || u.isStaff) return false;
    const [lead] = await this.db
      .select({ id: ambassadorLeads.id })
      .from(ambassadorLeads)
      .where(or(eq(ambassadorLeads.userId, userId), sql`lower(${ambassadorLeads.email}) = lower(${u.email})`))
      .limit(1);
    if (lead) return false;
    const now = new Date();
    const [claimed] = await this.db
      .insert(memberStats)
      .values({ userId, ambassadorInvitedAt: now })
      .onConflictDoUpdate({ target: memberStats.userId, set: { ambassadorInvitedAt: now }, where: isNull(memberStats.ambassadorInvitedAt) })
      .returning({ userId: memberStats.userId });
    if (!claimed) return false;
    const why = byLevel ? `You reached ${level!.name}` : `${ai.activatedInvitees} people you invited are now active`;
    await this.notify.notify({
      userId,
      type: 'announcement',
      objectType: 'user',
      objectId: userId,
      segments: [
        { text: 'You’re invited to become a Founding Ambassador', strong: true },
        { text: `. ${why}: apply in the Ambassadors section.`, strong: false },
      ],
      href: '/ambassadors',
      icon: 'users',
      dedupeKey: `ambassador_invite:${userId}`,
      windowMinutes: 60 * 24 * 365,
      forceInApp: true,
      email: {
        subject: 'You’re invited to become a Founding Ambassador',
        heading: 'Lead your chapter as a Founding Ambassador',
        paragraphs: [
          `${why} on Charter Mission. Members like you are who we want leading their chapters.`,
          'Apply in the Ambassadors section: tell us about yourself and how much time you can give, and the Ambassador team will be in touch.',
        ],
        buttonLabel: 'Apply now',
      },
    });
    return true;
  }
}

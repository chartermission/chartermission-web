import { and, eq, sql } from 'drizzle-orm';
import { COMPETITION_DEFAULTS, type CompetitionSettings } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { createPost } from '../social/social-helpers.js';
import { REASON } from '../moderation/fixtures.js';
import { eventually } from '../events/event-helpers.js';
import { SettingsService } from '../../src/infra/settings.service.js';
import { EventsService } from '../../src/infra/events.service.js';
import { EarningEvents } from '../../src/competition/earning.events.js';

const LONG = 'Here is a thoughtful post about building a co-operative in Lagos.';
const COMMENT = 'Great point, I would add the tax registration step too.';

describe('Earning points from activity (CM-MP-002)', () => {
  let t: TestApp;
  let settings: SettingsService;

  /** Net points (awards minus reversals) for a member, optionally for one action. */
  async function pts(userId: string, action?: string): Promise<number> {
    const [row] = await t.db
      .select({ n: sql<number>`coalesce(sum(${s.pointEntries.points}), 0)::int` })
      .from(s.pointEntries)
      .where(action ? and(eq(s.pointEntries.userId, userId), eq(s.pointEntries.action, action)) : eq(s.pointEntries.userId, userId));
    return row!.n;
  }

  async function configure(patch: (c: CompetitionSettings) => void) {
    const cfg = structuredClone(COMPETITION_DEFAULTS);
    patch(cfg);
    await settings.set('competition', cfg, null);
  }

  beforeAll(async () => {
    t = await createTestApp();
    settings = t.app.get(SettingsService);
  });
  afterEach(() => settings.set('competition', COMPETITION_DEFAULTS, null));
  afterAll(() => t.close());

  it('a published post scores once; short text-only posts, reposts and posts past the daily limit do not', async () => {
    const a = await createMember(t);
    const p1 = await createPost(a, LONG);
    expect(await pts(a.id, 'post')).toBe(5);
    await createPost(a, 'Too short');
    expect(await pts(a.id, 'post')).toBe(5);
    const other = await createMember(t);
    const original = await createPost(other, LONG);
    await a.post('/posts', { body: '', repostOfId: original.id }).expect(201);
    expect(await pts(a.id, 'post')).toBe(5);
    await createPost(a, `${LONG} Two`);
    await createPost(a, `${LONG} Three`);
    await createPost(a, `${LONG} Four`);
    // post.maxPerDay = 3
    expect(await pts(a.id, 'post')).toBe(15);
    const [entry] = await t.db.select().from(s.pointEntries).where(eq(s.pointEntries.dedupeKey, `post:${p1.id}`));
    expect(entry).toMatchObject({ board: 'contributors', subjectType: 'post', subjectId: p1.id, reason: 'Published a post' });
  });

  it('comments score for quality comments on other people’s posts, and go back when deleted', async () => {
    const author = await createMember(t);
    const c = await createMember(t);
    const post = await createPost(author, LONG);
    const good = (await c.post(`/posts/${post.id}/comments`, { body: COMMENT }).expect(201)).body;
    await c.post(`/posts/${post.id}/comments`, { body: 'Nice' }).expect(201);
    await author.post(`/posts/${post.id}/comments`, { body: COMMENT }).expect(201);
    expect(await pts(c.id, 'comment')).toBe(2);
    expect(await pts(author.id, 'comment')).toBe(0);
    await c.delete(`/comments/${good.id}`).expect(200);
    expect(await pts(c.id, 'comment')).toBe(0);
  });

  it('reactions pay the post author once per reactor, never for self-reactions, within the per-reactor daily limit', async () => {
    const a = await createMember(t);
    const b = await createMember(t);
    const posts = [];
    for (let i = 0; i < 4; i++) {
      const [p] = await t.db.insert(s.posts).values({ authorId: a.id, body: `${LONG} ${i}` }).returning();
      posts.push(p!);
    }
    await b.put('/reactions', { targetType: 'post', targetId: posts[0]!.id, kind: 'like' }).expect(200);
    expect(await pts(a.id, 'reaction_received')).toBe(1);
    // Changing, removing and adding again never scores twice.
    await b.put('/reactions', { targetType: 'post', targetId: posts[0]!.id, kind: 'insightful' }).expect(200);
    await b.delete('/reactions', { targetType: 'post', targetId: posts[0]!.id }).expect(200);
    await b.put('/reactions', { targetType: 'post', targetId: posts[0]!.id, kind: 'like' }).expect(200);
    expect(await pts(a.id, 'reaction_received')).toBe(1);
    await a.put('/reactions', { targetType: 'post', targetId: posts[1]!.id, kind: 'like' }).expect(200);
    expect(await pts(a.id, 'reaction_received')).toBe(1);
    for (const p of posts.slice(1)) await b.put('/reactions', { targetType: 'post', targetId: p.id, kind: 'support' }).expect(200);
    // maxReactionPointsFromOneMemberPerDay = 3
    expect(await pts(a.id, 'reaction_received')).toBe(3);
    const c = await createMember(t);
    await c.put('/reactions', { targetType: 'post', targetId: posts[3]!.id, kind: 'like' }).expect(200);
    expect(await pts(a.id, 'reaction_received')).toBe(4);
  });

  it('without distinctReactorsOnly a removed reaction takes its point back', async () => {
    await configure((c) => {
      c.quality.distinctReactorsOnly = false;
    });
    const a = await createMember(t);
    const b = await createMember(t);
    const [p] = await t.db.insert(s.posts).values({ authorId: a.id, body: LONG }).returning();
    await b.put('/reactions', { targetType: 'post', targetId: p!.id, kind: 'like' }).expect(200);
    await b.delete('/reactions', { targetType: 'post', targetId: p!.id }).expect(200);
    expect(await pts(a.id, 'reaction_received')).toBe(0);
    await b.put('/reactions', { targetType: 'post', targetId: p!.id, kind: 'like' }).expect(200);
    expect(await pts(a.id, 'reaction_received')).toBe(1);
  });

  it('a deleted post takes back its points and the reaction points it earned', async () => {
    const a = await createMember(t);
    const b = await createMember(t);
    const post = await createPost(a, LONG);
    await b.put('/reactions', { targetType: 'post', targetId: post.id, kind: 'like' }).expect(200);
    expect(await pts(a.id)).toBe(6);
    await a.delete(`/posts/${post.id}`).expect(200);
    expect(await pts(a.id)).toBe(0);
    const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, a.id));
    expect(st!.totalPoints).toBe(0);
    const reversals = await t.db.select().from(s.pointEntries).where(and(eq(s.pointEntries.userId, a.id), sql`${s.pointEntries.reversalOf} is not null`));
    expect(reversals.map((r) => r.reversalReason)).toEqual(['Post deleted', 'Post deleted']);
  });

  it('a moderator removing a post takes its points back; nothing is reversed when reverseOnRemoval is off', async () => {
    const mod = await createMember(t, { roles: ['moderator'], admin: true });
    const a = await createMember(t);
    const post = await createPost(a, LONG);
    await mod.post('/admin/moderation-actions', { targetType: 'post', targetId: post.id, action: 'remove', reason: REASON }).expect(201);
    expect(await pts(a.id, 'post')).toBe(0);

    await configure((c) => {
      c.quality.reverseOnRemoval = false;
    });
    const kept = await createPost(a, `${LONG} kept`);
    await a.delete(`/posts/${kept.id}`).expect(200);
    expect(await pts(a.id, 'post')).toBe(5);
  });

  it('helpful answer: one question pays one accepted answer at a time', async () => {
    const asker = await createMember(t);
    const b = await createMember(t);
    const c = await createMember(t);
    const q = await createPost(asker, 'How do I register a co-op in Ghana?', { type: 'question' });
    const ab = (await b.post(`/posts/${q.id}/comments`, { body: 'Start at the Department of Co-operatives.' }).expect(201)).body;
    const ac = (await c.post(`/posts/${q.id}/comments`, { body: 'Try the Registrar General first.' }).expect(201)).body;
    const own = (await asker.post(`/posts/${q.id}/comments`, { body: 'Answering my own question here.' }).expect(201)).body;

    await asker.put(`/posts/${q.id}/accepted-answer`, { commentId: ab.id }).expect(200);
    expect(await pts(b.id, 'helpful_answer')).toBe(10);
    await asker.put(`/posts/${q.id}/accepted-answer`, { commentId: ac.id }).expect(200);
    expect(await pts(b.id, 'helpful_answer')).toBe(0);
    expect(await pts(c.id, 'helpful_answer')).toBe(10);
    await asker.delete(`/posts/${q.id}/accepted-answer`).expect(200);
    expect(await pts(c.id, 'helpful_answer')).toBe(0);
    await asker.put(`/posts/${q.id}/accepted-answer`, { commentId: ab.id }).expect(200);
    expect(await pts(b.id, 'helpful_answer')).toBe(10);
    // The accepted answer deleted: its points go back.
    await b.delete(`/comments/${ab.id}`).expect(200);
    expect(await pts(b.id, 'helpful_answer')).toBe(0);
    await asker.put(`/posts/${q.id}/accepted-answer`, { commentId: own.id }).expect(200);
    expect(await pts(asker.id, 'helpful_answer')).toBe(0);
  });

  it('certificates score once per exam; learning completions wait for the Charter Center API', async () => {
    const m = await createMember(t);
    const [exam] = await t.db.select().from(s.exams).limit(1);
    const events = t.app.get(EventsService);
    await events.emit({ type: 'exam.certificate_issued', certificateId: crypto.randomUUID(), examId: exam!.id, userId: m.id });
    await events.emit({ type: 'exam.certificate_issued', certificateId: crypto.randomUUID(), examId: exam!.id, userId: m.id });
    expect(await pts(m.id, 'certificate')).toBe(100);
    const earning = t.app.get(EarningEvents);
    expect((await earning.awardLearning(m.id, 'course_complete', 'course-1')).granted).toBe(0);
  });

  it('daily visit: GET /me records the visit once a day', async () => {
    const m = await createMember(t);
    await m.get('/me').expect(200);
    await eventually(() => pts(m.id, 'daily_visit'), (n) => n === 2);
    await m.get('/me').expect(200);
    await new Promise((r) => setTimeout(r, 100));
    expect(await pts(m.id, 'daily_visit')).toBe(2);
    const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, m.id));
    expect(st!.currentStreak).toBe(1);
  });

  describe('invitations', () => {
    async function invite(inviter: { id: string }, invitee: { id: string }) {
      await t.db.insert(s.referrals).values({ inviterId: inviter.id, inviteeId: invitee.id });
      await t.app.get(EventsService).emit({ type: 'user.verified', userId: invitee.id });
    }

    it('the inviter earns on sign-up, then on activation (first post and profile), and is invited to apply as an Ambassador', async () => {
      await configure((c) => {
        c.activation.minProfilePercent = 30;
        c.ambassadorInvite.activatedInvitees = 1;
      });
      const inviter = await createMember(t);
      const invitee = await createMember(t);
      await invite(inviter, invitee);
      expect(await pts(inviter.id, 'invite_signup')).toBe(50);

      await createPost(invitee, LONG);
      expect(await pts(inviter.id, 'invite_activated')).toBe(0);
      await invitee.patch('/me/profile', { headline: 'Co-op founder', bio: 'Building co-ops.', city: 'Lagos', organisation: 'Co-op Lab' }).expect(200);
      expect(await pts(inviter.id, 'invite_activated')).toBe(150);
      const [ref] = await t.db.select().from(s.referrals).where(eq(s.referrals.inviteeId, invitee.id));
      expect(ref!.activatedAt).not.toBeNull();
      // Again: nothing more.
      await invitee.patch('/me/profile', { headline: 'Co-op founder and writer' }).expect(200);
      expect(await pts(inviter.id, 'invite_activated')).toBe(150);

      const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, inviter.id));
      expect(st!.ambassadorInvitedAt).not.toBeNull();
      const notes = await t.db.select().from(s.notifications).where(and(eq(s.notifications.userId, inviter.id), eq(s.notifications.type, 'announcement')));
      expect(notes).toHaveLength(1);
      expect(notes[0]!.data).toMatchObject({ href: '/ambassadors' });
    });

    it('staff invitees and self-referrals earn nothing', async () => {
      const inviter = await createMember(t);
      const staff = await createMember(t);
      await t.db.update(s.users).set({ isStaff: true }).where(eq(s.users.id, staff.id));
      await invite(inviter, staff);
      expect(await pts(inviter.id)).toBe(0);
      const self = await createMember(t);
      await invite(self, self);
      expect(await pts(self.id)).toBe(0);
    });

    it('reaching the configured level sends the Ambassador invitation once, never to existing Ambassador leads', async () => {
      await configure((c) => {
        c.levels = c.levels.map((l) => (l.key === 'explorer' ? { ...l, minPoints: 5 } : l));
        c.ambassadorInvite.levelKey = 'explorer';
      });
      const m = await createMember(t);
      await createPost(m, LONG);
      await createPost(m, `${LONG} again`);
      const notes = await t.db.select().from(s.notifications).where(and(eq(s.notifications.userId, m.id), eq(s.notifications.type, 'announcement')));
      expect(notes).toHaveLength(1);

      const lead = await createMember(t);
      await t.db.insert(s.ambassadorLeads).values({ fullName: lead.name, email: lead.email, countryCode: 'NG', userId: lead.id });
      await createPost(lead, LONG);
      const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, lead.id));
      expect(st!.ambassadorInvitedAt).toBeNull();
    });
  });
});

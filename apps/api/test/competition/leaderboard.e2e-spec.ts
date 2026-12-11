import { eq } from 'drizzle-orm';
import type { CompetitionMe, Leaderboard } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { PointsService } from '../../src/competition/points.service.js';
import { LeaderboardService } from '../../src/competition/leaderboard.service.js';
import { isoWeekKey, rangeForKey, weekStart } from '../../src/competition/periods.js';
import { COMPETITION_DEFAULTS } from '@chartermission/contracts';
import { at, eligibleMember, setCompetition, twoChapters } from './boards-helpers.js';

describe('Leaderboards (CM-MP-002)', () => {
  let t: TestApp;
  let points: PointsService;
  let boards: LeaderboardService;
  let n = 0;
  const give = (userId: string, pts: number, when: string, action: 'event_host' | 'certificate' | 'invite_signup' | 'helpful_answer' = 'event_host') =>
    points.award(userId, action, { dedupeKey: `t${++n}`, reason: 'Test', at: at(when), points: pts });

  beforeAll(async () => {
    t = await createTestApp();
    points = t.app.get(PointsService);
    boards = t.app.get(LeaderboardService);
    await setCompetition(t);
  });
  afterAll(() => t.close());

  it('period keys round-trip for weeks and months', () => {
    expect(isoWeekKey('2027-01-04')).toBe('2027-W01');
    expect(isoWeekKey('2026-12-31')).toBe('2026-W53');
    expect(weekStart('2027-03-10', 1)).toBe('2027-03-08');
    expect(rangeForKey('2027-W10', COMPETITION_DEFAULTS)).toMatchObject({ start: '2027-03-08', end: '2027-03-14' });
    expect(rangeForKey('2027-02', COMPETITION_DEFAULTS)).toMatchObject({ start: '2027-02-01', end: '2027-02-28' });
  });

  it('ranks eligible members with tie-breakers, scopes and tiers', async () => {
    const [ch1, ch2] = await twoChapters(t);
    const viewer = await eligibleMember(t, { chapterId: ch1.id });
    const a = await eligibleMember(t, { name: 'Ada', chapterId: ch1.id });
    const b = await eligibleMember(t, { name: 'Bola', chapterId: ch1.id });
    const c = await eligibleMember(t, { name: 'Chidi', chapterId: ch2.id, countryCode: 'GH' });
    const d = await eligibleMember(t, { name: 'Dayo', chapterId: ch2.id, countryCode: 'GH' });
    const e = await eligibleMember(t, { name: 'Efe', chapterId: ch1.id });
    const f = await eligibleMember(t, { name: 'Femi', chapterId: ch1.id });
    const fresh = await createMember(t, { name: 'New account' }); // < 7 days old, profile empty
    const staff = await eligibleMember(t, { name: 'Staffer' });

    // October 2026: A and B tie on 150 (B has an activated referral), C and D tie on 100
    // (D has a helpful answer inside it), E and F tie on 40 (E got there first).
    await give(a.id, 150, '2026-10-05T10:00:00Z');
    await give(b.id, 150, '2026-10-06T10:00:00Z');
    await t.db.insert(s.referrals).values({ inviterId: b.id, inviteeId: fresh.id, activatedAt: at('2026-10-07T10:00:00Z') });
    await give(c.id, 100, '2026-10-05T10:00:00Z');
    await give(d.id, 90, '2026-10-05T10:00:00Z');
    await give(d.id, 10, '2026-10-06T10:00:00Z', 'helpful_answer');
    await give(e.id, 40, '2026-10-02T10:00:00Z');
    await give(f.id, 40, '2026-10-03T10:00:00Z');
    await give(fresh.id, 500, '2026-10-04T10:00:00Z');
    await give(staff.id, 900, '2026-10-04T10:00:00Z');
    await t.db.update(s.users).set({ isStaff: true }).where(eq(s.users.id, staff.id));
    // A reversed entry counts in the sum.
    await give(viewer.id, 30, '2026-10-10T10:00:00Z');
    await points.reverse({ userId: viewer.id, fromDay: '2026-10-01', toDay: '2026-10-31' }, 'Test reversal');
    boards.clearCache();

    const res = await viewer.get('/competition/leaderboard?period=month&periodKey=2026-10');
    expect(res.status).toBe(200);
    const lb = res.body as Leaderboard;
    expect(lb.final).toBe(false);
    expect(lb.rows.map((r) => r.member.name)).toEqual(['Bola', 'Ada', 'Dayo', 'Chidi', 'Efe', 'Femi']);
    expect(lb.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(lb.rows.map((r) => r.tier)).toEqual(['T5', 'T5', 'T5', 'T5', 'T5', 'T4']);
    expect(lb.rows[0]!.chapter?.id).toBe(ch1.id);
    expect(lb.total).toBe(6);
    expect(lb.me).toBeNull();

    // Paging returns the viewer's row separately when it isn't on the page.
    const paged = (await a.get('/competition/leaderboard?period=month&periodKey=2026-10&limit=1')).body as Leaderboard;
    expect(paged.rows).toHaveLength(1);
    expect(paged.me).toMatchObject({ rank: 2, isMe: true, points: 150 });

    // Chapter scope defaults to the viewer's home chapter; country scope by code.
    const chapter = (await viewer.get('/competition/leaderboard?period=month&periodKey=2026-10&scope=chapter')).body as Leaderboard;
    expect(chapter.scopeId).toBe(ch1.id);
    expect(chapter.rows.map((r) => r.member.name)).toEqual(['Bola', 'Ada', 'Efe', 'Femi']);
    const gh = (await viewer.get('/competition/leaderboard?period=month&periodKey=2026-10&scope=country&scopeId=gh')).body as Leaderboard;
    expect(gh.rows.map((r) => r.member.name)).toEqual(['Dayo', 'Chidi']);

    // Boards filter by board; weeks have no tiers.
    const learners = (await viewer.get('/competition/leaderboard?board=learners&period=month&periodKey=2026-10')).body as Leaderboard;
    expect(learners.total).toBe(0);
    const week = (await viewer.get('/competition/leaderboard?period=week&periodKey=2026-W41')).body as Leaderboard;
    expect(week.rows.map((r) => r.member.name)).toEqual(['Bola', 'Ada', 'Dayo', 'Chidi']);
    expect(week.rows[0]!.tier).toBeNull();

    // Bad keys are validation errors.
    expect((await viewer.get('/competition/leaderboard?period=week&periodKey=2026-10')).status).toBe(422);
  });

  it('/competition/me: ranks, gaps, eligibility checklist; disabled hides boards', async () => {
    const [ch1] = await twoChapters(t);
    const me = await eligibleMember(t, { chapterId: ch1.id });
    const rival = await eligibleMember(t, { chapterId: ch1.id });
    const now = new Date();
    await give(rival.id, 80, now.toISOString());
    await give(me.id, 50, now.toISOString());
    boards.clearCache();
    const body = (await me.get('/competition/me')).body as CompetitionMe;
    expect(body.enabled).toBe(true);
    expect(body.totalPoints).toBe(50);
    expect(body.eligibility).toEqual([]);
    expect(body.homeChapter?.id).toBe(ch1.id);
    const month = body.ranks.find((r) => r.period === 'month' && r.scope === 'africa')!;
    expect(month).toMatchObject({ points: 50 });
    expect(month.rank).toBeGreaterThan(1);
    expect(month.gapToNext).toBeGreaterThan(0);
    expect(body.ranks.find((r) => r.scope === 'chapter')).toMatchObject({ rank: 2, gapToNext: 31, gapToTop10: 0 });
    expect(body.ranks.find((r) => r.period === 'week')).toBeDefined();

    const fresh = await createMember(t);
    const checklist = (await fresh.get('/competition/me')).body as CompetitionMe;
    expect(checklist.eligibility.find((i) => i.key === 'account_age')?.done).toBe(false);
    expect(checklist.eligibility.find((i) => i.key === 'profile')?.done).toBe(false);
    expect(checklist.eligibility.find((i) => i.key === 'email_verified')?.done).toBe(true);

    await setCompetition(t, (c) => ({ ...c, enabled: false }));
    const off = (await me.get('/competition/me')).body as CompetitionMe;
    expect(off.enabled).toBe(false);
    const empty = (await me.get('/competition/leaderboard')).body as Leaderboard;
    expect(empty.rows).toEqual([]);
    await setCompetition(t);
  });

  it('profile completeness gates the boards (same rule as the profile)', async () => {
    const m = await eligibleMember(t);
    await give(m.id, 10, '2026-09-10T10:00:00Z');
    boards.clearCache();
    let lb = (await m.get('/competition/leaderboard?period=month&periodKey=2026-09')).body as Leaderboard;
    expect(lb.rows.some((r) => r.isMe)).toBe(true);
    await t.db.update(s.memberProfiles).set({ city: null }).where(eq(s.memberProfiles.userId, m.id)); // 46%
    boards.clearCache();
    lb = (await m.get('/competition/leaderboard?period=month&periodKey=2026-09')).body as Leaderboard;
    expect(lb.rows.some((r) => r.isMe)).toBe(false);
    const profile = await m.get('/me/profile');
    if (profile.status === 200) expect(profile.body.completeness?.percent).toBe(46);
  });

  it('rules view lists enabled actions in plain English', async () => {
    const m = await createMember(t);
    const res = await m.get('/competition/rules');
    expect(res.status).toBe(200);
    expect(res.body.actions.find((a: { action: string }) => a.action === 'post')).toMatchObject({ label: 'Share a post', points: 5 });
    expect(res.body.actions.find((a: { action: string }) => a.action === 'lesson_complete')).toBeUndefined();
    expect(res.body.tiers).toHaveLength(5);
  });
});

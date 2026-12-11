import { and, eq } from 'drizzle-orm';
import type { Leaderboard, MonthlyResults, StatusAwardView, WeeklyTop } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { PointsService } from '../../src/competition/points.service.js';
import { LeaderboardService } from '../../src/competition/leaderboard.service.js';
import { CycleService } from '../../src/competition/cycle.service.js';
import { SettingsService } from '../../src/infra/settings.service.js';
import { at, eligibleMember, setCompetition, twoChapters } from './boards-helpers.js';

describe('Competition cycle: lock, review, publish, statuses (CM-MP-002)', () => {
  let t: TestApp;
  let points: PointsService;
  let boards: LeaderboardService;
  let cycle: CycleService;
  let n = 0;
  const give = (userId: string, pts: number, when: string, action: 'event_host' | 'certificate' = 'event_host') =>
    points.award(userId, action, { dedupeKey: `c${++n}`, reason: 'Test', at: at(when), points: pts });

  beforeAll(async () => {
    t = await createTestApp();
    points = t.app.get(PointsService);
    boards = t.app.get(LeaderboardService);
    cycle = t.app.get(CycleService);
    await setCompetition(t, (c) => ({ ...c, chapterCup: { ...c.chapterCup, minActiveMembers: 1 } }));
  });
  afterAll(() => t.close());

  it('locks a week (published at once), shows it on the home page and invites unverified top members', async () => {
    const top = await eligibleMember(t, { name: 'Weekly Top' });
    const second = await eligibleMember(t, { name: 'Weekly Second', verified: true });
    await give(top.id, 60, '2026-08-11T10:00:00Z'); // week 2026-W33 (Aug 10–16)
    await give(second.id, 30, '2026-08-12T10:00:00Z');
    const p = await cycle.lock('week', '2026-W33');
    expect(p.status).toBe('published');
    expect(p.participants).toBe(2);
    // Locking again is a no-op.
    expect((await cycle.lock('week', '2026-W33')).id).toBe(p.id);

    const wt = (await top.get('/competition/weekly-top')).body as WeeklyTop;
    expect(wt.periodKey).toBe('2026-W33');
    expect(wt.rows.map((r) => r.member.name)).toEqual(['Weekly Top', 'Weekly Second']);

    const invites = await t.db.select().from(s.notifications).where(eq(s.notifications.type, 'competition_verify_invite'));
    expect(invites.map((i) => i.userId)).toEqual([top.id]);

    const lb = (await top.get('/competition/leaderboard?period=week&periodKey=2026-W33')).body as Leaderboard;
    expect(lb.final).toBe(true);
    expect(lb.rows[0]!.member.id).toBe(top.id);

    // A week that hasn't ended can't be locked.
    await expect(cycle.lock('week', '2099-W01')).rejects.toThrow();
  });

  it('locks a month into review with flags, publishes winners and honours', async () => {
    const [ch1, ch2] = await twoChapters(t);
    const tv = await eligibleMember(t, { name: 'Top Voice', chapterId: ch1.id, verified: true });
    const unverified = await eligibleMember(t, { name: 'Not Verified', chapterId: ch1.id });
    const third = await eligibleMember(t, { name: 'Third', chapterId: ch2.id, verified: true });
    const spiker = await eligibleMember(t, { name: 'Spiker', chapterId: ch2.id, verified: true });

    // June: tv and third are T5 (gold ring needs two months in a row).
    await give(tv.id, 100, '2026-06-10T10:00:00Z');
    await give(third.id, 90, '2026-06-10T10:00:00Z');
    const june = await cycle.lock('month', '2026-06');
    expect(june.status).toBe('in_review');
    await cycle.publish(june.id, null, { force: true });

    // July.
    await give(tv.id, 300, '2026-07-05T10:00:00Z'); // contributors board (event_host)
    await give(unverified.id, 500, '2026-07-06T10:00:00Z', 'certificate'); // learners
    await give(third.id, 200, '2026-07-07T10:00:00Z');
    await give(spiker.id, 10, '2026-07-02T10:00:00Z');
    await give(spiker.id, 150, '2026-07-30T10:00:00Z');
    const july = await cycle.lock('month', '2026-07');
    expect(july.status).toBe('in_review');
    expect(july.reviewUntil).not.toBeNull();
    expect(july.participants).toBe(4);

    const flags = await t.db.select().from(s.fairPlayFlags).where(eq(s.fairPlayFlags.periodId, july.id));
    expect(flags.map((f) => `${f.kind}:${f.userId}`).sort()).toEqual([`spike:${spiker.id}`, `unverified_winner:${unverified.id}`].sort());

    // Members see the locked (not yet final) standings.
    const locked = (await tv.get('/competition/leaderboard?period=month&periodKey=2026-07')).body as Leaderboard;
    expect(locked.final).toBe(false);
    expect(locked.rows.map((r) => r.member.name)).toEqual(['Not Verified', 'Top Voice', 'Third', 'Spiker']);

    await expect(cycle.publish(july.id, null)).rejects.toThrow(/fair-play/);
    for (const f of flags) await t.db.update(s.fairPlayFlags).set({ status: 'cleared' }).where(eq(s.fairPlayFlags.id, f.id));
    const published = await cycle.publish(july.id, null);
    expect(published.status).toBe('published');
    expect((await cycle.publish(july.id, null)).status).toBe('published'); // idempotent

    const awards = await t.db.select().from(s.statusAwards).where(eq(s.statusAwards.periodKey, '2026-07'));
    const has = (userId: string, kind: string) => awards.some((a) => a.userId === userId && a.kind === kind);
    // Rank 1 is unverified: Member of the Month, gold frame and Top Voice go to the next verified member.
    expect(has(unverified.id, 'member_of_month')).toBe(false);
    expect(has(tv.id, 'member_of_month')).toBe(true);
    expect(has(tv.id, 'gold_frame')).toBe(true);
    expect(has(tv.id, 'top_voice')).toBe(true);
    expect(has(tv.id, 'chapter_top_voice')).toBe(true);
    expect(has(third.id, 'chapter_top_voice')).toBe(true);
    expect(has(tv.id, 'podium')).toBe(true);
    expect(has(unverified.id, 'podium')).toBe(false);
    expect(has(tv.id, 'gold_ring')).toBe(true); // T5 in June and July
    expect(has(third.id, 'gold_ring')).toBe(true);
    expect(has(spiker.id, 'gold_ring')).toBe(false);
    expect(has(spiker.id, 'tier_badge')).toBe(true);
    expect(has(tv.id, 'search_highlight')).toBe(true);
    const stamp = await t.db
      .select()
      .from(s.statusAwards)
      .where(and(eq(s.statusAwards.userId, tv.id), eq(s.statusAwards.label, 'Top Voice · Jul 2026')));
    expect(stamp[0]?.endsAt).toBeNull();
    expect(awards.some((a) => a.kind === 'chapter_cup')).toBe(true);

    // Honours on MemberRef, statuses on the profile, published results.
    boards.clearCache();
    const lb = (await tv.get('/competition/leaderboard?period=month&periodKey=2026-07')).body as Leaderboard;
    expect(lb.final).toBe(true);
    expect(lb.rows.find((r) => r.member.id === tv.id)!.member.honours).toEqual({ goldFrame: true, goldRing: true });
    expect(lb.rows.find((r) => r.member.id === unverified.id)!.member.honours).toBeUndefined();
    const st = (await third.get(`/competition/members/${tv.handle}/statuses`)).body as StatusAwardView[];
    expect(st.some((x) => x.kind === 'top_voice' && x.active)).toBe(true);
    const results = (await third.get('/competition/results')).body as MonthlyResults;
    expect(results.periodKey).toBe('2026-07');
    expect(results.topVoice?.id).toBe(tv.id);
    expect(results.chapterCup.length).toBeGreaterThan(0);
    expect((await third.get('/competition/results?periodKey=2020-01')).status).toBe(404);

    const notes = await t.db.select().from(s.notifications).where(eq(s.notifications.userId, tv.id));
    expect(notes.some((x) => x.type === 'competition_results')).toBe(true);
    expect(notes.some((x) => x.type === 'competition_status')).toBe(true);
  });

  it('actioned flag reverses the period points and recomputes the results', async () => {
    const cheat = await eligibleMember(t, { name: 'Cheat', verified: true });
    const honest = await eligibleMember(t, { name: 'Honest', verified: true });
    await give(cheat.id, 400, '2026-05-10T10:00:00Z');
    await give(honest.id, 100, '2026-05-10T10:00:00Z');
    const may = await cycle.lock('month', '2026-05');
    const admin = await createMember(t, { roles: ['platform_admin'], admin: true });
    const flag = (await admin.post(`/admin/competition/periods/${may.id}/flags`, { userId: cheat.id, detail: 'Reaction ring' })).body;
    expect(flag.kind).toBe('manual');
    expect((await admin.post(`/admin/competition/periods/${may.id}/publish`, {})).status).toBe(409);
    const decided = await admin.post(`/admin/competition/flags/${flag.id}/decide`, { status: 'actioned', note: 'Reaction ring' });
    expect(decided.status).toBe(200);
    boards.clearCache();
    const lb = (await honest.get('/competition/leaderboard?period=month&periodKey=2026-05')).body as Leaderboard;
    expect(lb.rows.map((r) => r.member.name)).toEqual(['Honest']);
    expect((await admin.post(`/admin/competition/periods/${may.id}/publish`, {})).body.status).toBe('published');
  });

  it('run() is idempotent and auto-publishes after review; Friday thanks drafts once', async () => {
    await setCompetition(t, (c) => ({
      ...c,
      schedule: { ...c.schedule, autoPublish: true, reviewWorkingDays: 0 },
      eligibility: { ...c.eligibility, winnersMustBeVerified: false },
    }));
    const now = at('2026-09-02T01:00:00Z'); // locks 2026-08 and week 2026-W35
    const first = await cycle.run(now);
    expect(first.lockedMonth).toBe('2026-08');
    expect(first.lockedWeek).toBe('2026-W35');
    const second = await cycle.run(now);
    expect(second.lockedMonth).toBeNull();
    expect(second.lockedWeek).toBeNull();
    const [aug] = await t.db.select().from(s.competitionPeriods).where(and(eq(s.competitionPeriods.kind, 'month'), eq(s.competitionPeriods.periodKey, '2026-08')));
    expect(aug!.status).toBe('published');

    const official = await createMember(t, { name: 'Charter Mission' });
    await t.app.get(SettingsService).set('messaging', { senderId: official.id }, null);
    const m = await eligibleMember(t, { name: 'Friday Star' });
    await give(m.id, 70, '2026-09-08T10:00:00Z'); // week of Mon 7 Sep; Friday is 11 Sep
    boards.clearCache();
    const cfg = await boards.config();
    expect(await cycle.fridayThanks(cfg, at('2026-09-11T09:00:00Z'))).toBe(true);
    expect(await cycle.fridayThanks(cfg, at('2026-09-11T09:15:00Z'))).toBe(false);
    const drafts = await t.db.select().from(s.postDrafts).where(eq(s.postDrafts.authorId, official.id));
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.status).toBe('held');
    expect(String(drafts[0]!.payload.body)).toContain('Friday Star');
    await setCompetition(t);
  });
});

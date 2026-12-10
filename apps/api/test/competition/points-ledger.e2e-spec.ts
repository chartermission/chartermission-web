import { eq } from 'drizzle-orm';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { PointsService } from '../../src/competition/points.service.js';
import { SettingsService } from '../../src/infra/settings.service.js';
import { COMPETITION_DEFAULTS } from '@chartermission/contracts';

describe('Points ledger (CM-MP-002)', () => {
  let t: TestApp;
  let points: PointsService;
  beforeAll(async () => {
    t = await createTestApp();
    points = t.app.get(PointsService);
  });
  afterAll(() => t.close());

  it('awards once per dedupe key, holds the daily cap and keeps learning outside it', async () => {
    const m = await createMember(t);
    const settings = t.app.get(SettingsService);
    await settings.set('competition', { ...COMPETITION_DEFAULTS, dailyCap: 10 }, null);
    const a = await points.award(m.id, 'comment', { dedupeKey: 'c1', reason: 'Comment' });
    const dup = await points.award(m.id, 'comment', { dedupeKey: 'c1', reason: 'Comment' });
    expect(a.granted).toBe(2);
    expect(dup.granted).toBe(0);
    for (let i = 2; i <= 6; i++) await points.award(m.id, 'comment', { dedupeKey: `c${i}`, reason: 'Comment' });
    expect(await points.cappedToday(m.id)).toBe(10);
    const capped = await points.award(m.id, 'helpful_answer', { dedupeKey: 'h1', reason: 'Helpful' });
    expect(capped).toMatchObject({ granted: 0, requested: 10 });
    const cert = await points.award(m.id, 'certificate', { dedupeKey: 'x1', reason: 'Certificate' });
    expect(cert.granted).toBe(100);
    const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, m.id));
    expect(st!.totalPoints).toBe(110);
    await settings.set('competition', COMPETITION_DEFAULTS, null);
  });

  it('reverses and restores', async () => {
    const m = await createMember(t);
    await points.award(m.id, 'post', { dedupeKey: 'post:p1', reason: 'Post', subjectType: 'post', subjectId: 'p1' });
    const removed = await points.reverse({ subjectType: 'post', subjectId: 'p1' }, 'Post deleted');
    expect(removed).toBe(5);
    const [rev] = await t.db.select().from(s.pointEntries).where(eq(s.pointEntries.dedupeKey, `reversal:${(await t.db.select().from(s.pointEntries).where(eq(s.pointEntries.dedupeKey, 'post:p1')))[0]!.id}`));
    expect(rev!.points).toBe(-5);
    await points.restore(rev!.id, null);
    const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, m.id));
    expect(st!.totalPoints).toBe(5);
  });

  it('counts streaks and pays milestone bonuses; staff earn nothing', async () => {
    const m = await createMember(t);
    const start = new Date('2027-01-01T10:00:00Z');
    for (let i = 0; i < 3; i++) await points.recordVisit(m.id, new Date(start.getTime() + i * 86_400_000));
    const [st] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, m.id));
    expect(st!.currentStreak).toBe(3);
    expect(st!.totalPoints).toBe(3 * 2 + 20);
    const staff = await createMember(t);
    await t.db.update(s.users).set({ isStaff: true }).where(eq(s.users.id, staff.id));
    expect((await points.award(staff.id, 'post', { dedupeKey: 'p', reason: 'Post' })).granted).toBe(0);
  });

  it('treats any admin-console role as Team, even without the staff flag', async () => {
    const admin = await createMember(t, { roles: ['platform_admin'] });
    expect((await points.award(admin.id, 'post', { dedupeKey: 'p', reason: 'Post' })).granted).toBe(0);
    const host = await createMember(t, { roles: ['event_host'] });
    expect((await points.award(host.id, 'post', { dedupeKey: 'p', reason: 'Post' })).granted).toBe(5);
  });
});

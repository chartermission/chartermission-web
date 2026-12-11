import { and, desc, eq } from 'drizzle-orm';
import { COMPETITION_DEFAULTS, type AdminMemberPoints, type CompetitionOverview, type PointsHistory } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { PointsService } from '../../src/competition/points.service.js';
import { LeaderboardService } from '../../src/competition/leaderboard.service.js';
import { at, eligibleMember, setCompetition } from './boards-helpers.js';

describe('Admin competition API (CM-MP-002)', () => {
  let t: TestApp;
  let points: PointsService;
  let admin: Awaited<ReturnType<typeof createMember>>;

  beforeAll(async () => {
    t = await createTestApp();
    points = t.app.get(PointsService);
    await setCompetition(t);
    admin = await createMember(t, { roles: ['platform_admin'], admin: true });
  });
  afterAll(() => t.close());

  const lastAudit = async (action: string) =>
    (await t.db.select().from(s.auditLog).where(eq(s.auditLog.action, action)).orderBy(desc(s.auditLog.id)).limit(1))[0];

  it('needs competition.manage', async () => {
    const member = await createMember(t);
    expect((await member.get('/admin/competition/settings')).status).toBe(403);
    const moderator = await createMember(t, { roles: ['moderator'], admin: true });
    expect((await moderator.get('/admin/competition/settings')).status).toBe(403);
    expect((await admin.get('/admin/competition/settings')).status).toBe(200);
  });

  it('edits, validates, audits and resets the configurator', async () => {
    const cur = (await admin.get('/admin/competition/settings')).body;
    expect(cur.dailyCap).toBe(COMPETITION_DEFAULTS.dailyCap);

    const overlapping = structuredClone(COMPETITION_DEFAULTS);
    overlapping.tiers[1]!.fromRank = 3;
    const bad = await admin.put('/admin/competition/settings', overlapping);
    expect(bad.status).toBe(422);
    const badZone = await admin.put('/admin/competition/settings', { ...COMPETITION_DEFAULTS, timeZone: 'Mars/Olympus' });
    expect(badZone.status).toBe(422);
    expect(badZone.body.error.fields.timeZone).toBeDefined();

    const ok = await admin.put('/admin/competition/settings', { ...COMPETITION_DEFAULTS, dailyCap: 200, timeZone: 'Africa/Lagos' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ dailyCap: 200, timeZone: 'Africa/Lagos' });
    const audit = await lastAudit('settings.competition.updated');
    expect(audit?.actorId).toBe(admin.id);
    expect((audit!.after as { dailyCap: number }).dailyCap).toBe(200);

    const reset = await admin.post('/admin/competition/settings/reset');
    expect(reset.status).toBe(200);
    expect(reset.body.dailyCap).toBe(COMPETITION_DEFAULTS.dailyCap);
    expect(await lastAudit('settings.competition.reset')).toBeDefined();

    const rebuilt = await admin.post('/admin/competition/rebuild-stats');
    expect(rebuilt.status).toBe(200);
    expect(typeof rebuilt.body.members).toBe('number');
  });

  it('adjusts and reverses points; the member appeals; an upheld appeal restores them', async () => {
    const m = await eligibleMember(t, { name: 'Appellant' });
    const adj = await admin.post('/admin/competition/adjust', { userId: m.id, points: 40, board: 'contributors', reason: 'Community award' });
    expect(adj.status).toBe(201);
    expect(adj.body).toMatchObject({ action: 'manual_adjustment', points: 40, reason: 'Community award' });
    expect(await lastAudit('competition.points_adjusted')).toBeDefined();

    const award = await points.award(m.id, 'event_host', { dedupeKey: 'ev1', reason: 'Hosted an event', subjectType: 'event', subjectId: crypto.randomUUID() });
    const rev = await admin.post(`/admin/competition/entries/${award.entryId}/reverse`, { reason: 'Event did not happen' });
    expect(rev.status).toBe(200);
    expect(rev.body).toMatchObject({ reversal: true, points: -100, reversalReason: 'Event did not happen', canAppeal: true });
    expect((await admin.post(`/admin/competition/entries/${award.entryId}/reverse`, { reason: 'Again' })).status).toBe(409);

    const hist = (await m.get('/competition/history')).body as PointsHistory;
    expect(hist.items[0]).toMatchObject({ id: rev.body.id, canAppeal: true });
    expect(hist.items.map((i) => i.points)).toEqual([-100, 100, 40]);
    const page = (await m.get('/competition/history?limit=2')).body as PointsHistory;
    expect(page.items).toHaveLength(2);
    const next = (await m.get(`/competition/history?limit=2&cursor=${page.nextCursor}`)).body as PointsHistory;
    expect(next.items.map((i) => i.points)).toEqual([40]);

    // Only reversals can be appealed, once.
    expect((await m.post(`/competition/history/${award.entryId}/appeal`, { statement: 'Please look again at this' })).status).toBe(400);
    const appeal = await m.post(`/competition/history/${rev.body.id}/appeal`, { statement: 'The event did happen, here is the link' });
    expect(appeal.status).toBe(201);
    expect(appeal.body).toMatchObject({ canAppeal: false, appeal: { status: 'pending' } });
    expect((await m.post(`/competition/history/${rev.body.id}/appeal`, { statement: 'The event did happen, again' })).status).toBe(409);
    const other = await createMember(t);
    expect((await other.post(`/competition/history/${rev.body.id}/appeal`, { statement: 'Not my entry at all' })).status).toBe(404);

    const pending = (await admin.get('/admin/competition/appeals?status=pending')).body;
    expect(pending).toHaveLength(1);
    const decided = await admin.post(`/admin/competition/appeals/${pending[0].id}/decide`, { status: 'upheld', note: 'Confirmed' });
    expect(decided.status).toBe(200);
    expect(decided.body.status).toBe('upheld');
    expect((await admin.post(`/admin/competition/appeals/${pending[0].id}/decide`, { status: 'upheld' })).status).toBe(409);
    const [stats] = await t.db.select().from(s.memberStats).where(eq(s.memberStats.userId, m.id));
    expect(stats!.totalPoints).toBe(140);
    const note = await t.db
      .select()
      .from(s.notifications)
      .where(and(eq(s.notifications.userId, m.id), eq(s.notifications.type, 'points_appeal_decided')));
    expect(note).toHaveLength(1);

    const detail = (await admin.get(`/admin/competition/members/${m.handle}`)).body as AdminMemberPoints;
    expect(detail.totalPoints).toBe(140);
    expect(detail.history.items[0]!.reason).toContain('restored on appeal');
    expect((await admin.get('/admin/competition/members/nobody-here')).status).toBe(404);
  });

  it('grants, lists and revokes statuses', async () => {
    const m = await eligibleMember(t);
    const g = await admin.post('/admin/competition/statuses', { userId: m.id, kind: 'gold_frame', label: 'Gold frame', periodKey: '2027-01' });
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ kind: 'gold_frame', active: true, member: { id: m.id } });
    expect((await admin.post('/admin/competition/statuses', { userId: m.id, kind: 'gold_frame', label: 'Gold frame', periodKey: '2027-01' })).status).toBe(409);
    expect((await m.get('/competition/me')).body.honours).toEqual({ goldFrame: true, goldRing: false });
    const list = (await admin.get('/admin/competition/statuses?kind=gold_frame&active=true')).body;
    expect(list.some((r: { id: string }) => r.id === g.body.id)).toBe(true);
    const rv = await admin.post(`/admin/competition/statuses/${g.body.id}/revoke`, { reason: 'Granted by mistake' });
    expect(rv.status).toBe(200);
    expect(rv.body).toMatchObject({ active: false, revokeReason: 'Granted by mistake' });
    expect((await m.get('/competition/me')).body.honours).toEqual({ goldFrame: false, goldRing: false });
    expect(await lastAudit('competition.status_revoked')).toBeDefined();
  });

  it('overview, admin boards, periods: lock, detail and publish', async () => {
    const m = await eligibleMember(t, { name: 'Overview Star', verified: true });
    await points.award(m.id, 'event_host', { dedupeKey: 'ov1', reason: 'Test', at: new Date() });
    await points.award(m.id, 'event_host', { dedupeKey: 'ov2', reason: 'Test', at: at('2026-04-10T10:00:00Z') });
    t.app.get(LeaderboardService).clearCache(); // boards are cached for a minute
    const ov = (await admin.get('/admin/competition/overview')).body as CompetitionOverview;
    expect(ov.month.participants).toBeGreaterThan(0);
    expect(ov.pointsByAction.find((p) => p.action === 'event_host')).toBeDefined();
    expect(ov.topNow.some((r) => r.member.id === m.id)).toBe(true);

    expect((await admin.get('/admin/competition/leaderboard?scope=chapter')).status).toBe(422);
    expect((await admin.get('/admin/competition/leaderboard?scope=country&scopeId=NG')).status).toBe(200);

    const lock = await admin.post('/admin/competition/periods/lock', { kind: 'month', periodKey: '2026-04' });
    expect(lock.status).toBe(200);
    expect(lock.body).toMatchObject({ periodKey: '2026-04', status: 'in_review', participants: 1 });
    expect(await lastAudit('competition.period_locked')).toBeDefined();
    expect((await admin.post('/admin/competition/periods/lock', { kind: 'month', periodKey: '2099-01' })).status).toBe(409);

    const list = (await admin.get('/admin/competition/periods?kind=month')).body;
    expect(list[0].periodKey).toBe('2026-04');
    const detail = (await admin.get(`/admin/competition/periods/${lock.body.id}`)).body;
    expect(detail.boards).toHaveLength(4);
    expect(detail.boards.find((b: { board: string }) => b.board === 'overall').rows[0].member.id).toBe(m.id);
    expect(detail.topVoice.id).toBe(m.id);
    const pub = await admin.post(`/admin/competition/periods/${lock.body.id}/publish`, {});
    expect(pub.body.status).toBe('published');
    expect(await lastAudit('competition.period_published')).toBeDefined();
    expect((await admin.get('/admin/competition/periods/not-a-uuid')).status).toBe(404);
  });
});

import { and, eq } from 'drizzle-orm';
import { COMPETITION_DEFAULTS } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { chapterId } from '../events/event-helpers.js';
import { SettingsService } from '../../src/infra/settings.service.js';

describe('Home chapter (CM-MP-002)', () => {
  let t: TestApp;
  let nigeria: string;
  let ghana: string;
  beforeAll(async () => {
    t = await createTestApp();
    nigeria = await chapterId(t, 'nigeria');
    ghana = await chapterId(t, 'ghana');
  });
  afterAll(() => t.close());

  async function follows(userId: string, chapter: string) {
    const rows = await t.db
      .select()
      .from(s.follows)
      .where(and(eq(s.follows.followerId, userId), eq(s.follows.targetType, 'chapter'), eq(s.follows.targetId, chapter)));
    return rows.length > 0;
  }

  it('is required until chosen; choosing it follows the chapter and starts the cooldown', async () => {
    const m = await createMember(t);
    const before = await m.get('/me/home-chapter').expect(200);
    expect(before.body).toEqual({ homeChapter: null, required: true, canChangeAt: null });
    const me = await m.get('/me').expect(200);
    expect(me.body).toMatchObject({ homeChapter: null, homeChapterRequired: true });

    const chosen = await m.put('/me/home-chapter', { chapterId: nigeria }).expect(200);
    expect(chosen.body.homeChapter).toMatchObject({ id: nigeria, slug: 'nigeria' });
    expect(chosen.body.required).toBe(false);
    expect(Date.parse(chosen.body.canChangeAt) - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect(await follows(m.id, nigeria)).toBe(true);
    const me2 = await m.get('/me').expect(200);
    expect(me2.body).toMatchObject({ homeChapter: { id: nigeria }, homeChapterRequired: false });

    // Same chapter again is fine; another one waits for the cooldown.
    await m.put('/me/home-chapter', { chapterId: nigeria }).expect(200);
    const blocked = await m.put('/me/home-chapter', { chapterId: ghana }).expect(409);
    expect(blocked.body.error.message).toMatch(/change it again on/);

    // Once the cooldown has passed the member can move.
    await t.db.update(s.memberProfiles).set({ homeChapterSetAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(s.memberProfiles.userId, m.id));
    const moved = await m.put('/me/home-chapter', { chapterId: ghana }).expect(200);
    expect(moved.body.homeChapter.id).toBe(ghana);
    expect(await follows(m.id, ghana)).toBe(true);
  });

  it('only active chapters can be chosen; a zero cooldown allows any change', async () => {
    const m = await createMember(t);
    const [closed] = await t.db.select().from(s.chapters).where(eq(s.chapters.slug, 'kenya'));
    await t.db.update(s.chapters).set({ status: 'dormant' }).where(eq(s.chapters.id, closed!.id));
    await m.put('/me/home-chapter', { chapterId: closed!.id }).expect(422);
    await m.put('/me/home-chapter', { chapterId: crypto.randomUUID() }).expect(422);
    await t.db.update(s.chapters).set({ status: 'active' }).where(eq(s.chapters.id, closed!.id));

    const settings = t.app.get(SettingsService);
    await settings.set('competition', { ...COMPETITION_DEFAULTS, homeChapter: { required: true, changeCooldownDays: 0 } }, null);
    await m.put('/me/home-chapter', { chapterId: nigeria }).expect(200);
    const again = await m.put('/me/home-chapter', { chapterId: ghana }).expect(200);
    expect(again.body.canChangeAt).toBeNull();
    await settings.set('competition', COMPETITION_DEFAULTS, null);
  });

  it('staff can set a member’s home chapter from the console, without the cooldown, and it is audited', async () => {
    const admin = await createMember(t, { roles: ['platform_admin'], admin: true });
    const moderator = await createMember(t, { roles: ['moderator'], admin: true });
    const m = await createMember(t);
    await m.put('/me/home-chapter', { chapterId: nigeria }).expect(200);

    await moderator.put(`/admin/competition/members/${m.id}/home-chapter`, { chapterId: ghana }).expect(403);
    const res = await admin.put(`/admin/competition/members/${m.id}/home-chapter`, { chapterId: ghana }).expect(200);
    expect(res.body.homeChapter.id).toBe(ghana);
    expect(await follows(m.id, ghana)).toBe(true);
    const [log] = await t.db.select().from(s.auditLog).where(and(eq(s.auditLog.action, 'competition.home_chapter.set'), eq(s.auditLog.targetId, m.id)));
    expect(log).toMatchObject({ actorId: admin.id });
    await admin.put(`/admin/competition/members/${crypto.randomUUID()}/home-chapter`, { chapterId: ghana }).expect(404);
  });

  it('points earned keep the chapter they were earned under', async () => {
    const m = await createMember(t);
    await m.put('/me/home-chapter', { chapterId: nigeria }).expect(200);
    await m.post('/posts', { body: 'A long enough post about the Nigeria chapter meetup.' }).expect(201);
    const [entry] = await t.db.select().from(s.pointEntries).where(eq(s.pointEntries.userId, m.id));
    expect(entry!.chapterId).toBe(nigeria);
  });
});

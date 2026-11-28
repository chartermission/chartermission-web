import { and, asc, eq } from 'drizzle-orm';
import type { AdminEventRow, EventDetail, EventSummary, Page } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { DAY, HOUR, eventInput, type Member } from './event-helpers.js';

/*
 * Recurring events: every week (or every few weeks) or on chosen dates. Each date is an event of its
 * own, sharing a series id; lists of upcoming events show the next date; edits and cancellations can
 * cover this date or this and later dates; review decides the whole series.
 */
describe('Events: recurring (weekly and chosen dates)', () => {
  let t: TestApp;
  let staff: Member;
  let host: Member;
  let member: Member;
  let admin: Member;

  beforeAll(async () => {
    t = await createTestApp();
    staff = await createMember(t, { name: 'Staff Publisher', roles: ['platform_admin'] });
    host = await createMember(t, { name: 'Series Host', roles: ['event_host'] });
    member = await createMember(t, { name: 'Plain Member' });
    admin = await createMember(t, { name: 'Reviewing Admin', roles: ['platform_admin'], admin: true });
  });
  afterAll(async () => {
    await t.close();
  });

  const seriesRows = (seriesId: string) => t.db.select().from(s.events).where(eq(s.events.seriesId, seriesId)).orderBy(asc(s.events.startsAt));
  const upcoming = async (who: Member, query: Record<string, string> = {}) => ((await who.get('/events').query({ limit: '50', ...query }).expect(200)).body as Page<EventSummary>).items;
  const local = (iso: string, tz: string) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

  it('a weekly event becomes one draft per date, at the same local time across a clock change', async () => {
    // London leaves summer time on 31 Oct 2027: 18:00 stays 18:00 local, so the UTC hour moves.
    const created = (
      await host
        .post('/events', eventInput({ title: 'Weekly Trade Clinic', startsAt: '2027-10-20T18:00:00+01:00', endsAt: '2027-10-20T19:30:00+01:00', timezone: 'Europe/London', repeat: { kind: 'weekly', count: 3 } }))
        .expect(201)
    ).body as EventDetail;
    expect(created.series).toMatchObject({ kind: 'weekly', everyWeeks: 1, total: 4, upcoming: 4 });
    expect(created.status).toBe('draft');
    expect(created.dates.map((d) => d.startsAt)).toEqual(['2027-10-20T17:00:00.000Z', '2027-10-27T17:00:00.000Z', '2027-11-03T18:00:00.000Z', '2027-11-10T18:00:00.000Z']);
    expect(new Set(created.dates.map((d) => local(d.startsAt, 'Europe/London')))).toEqual(new Set(['Wed 18:00']));
    expect(created.dates[0]!.id).toBe(created.id);
    // Each date is an event of its own, 90 minutes long, with its own address.
    const rows = await seriesRows(created.series!.id);
    expect(rows.map((r) => r.slug)).toEqual(['weekly-trade-clinic', 'weekly-trade-clinic-2027-10-27', 'weekly-trade-clinic-2027-11-03', 'weekly-trade-clinic-2027-11-10']);
    expect(rows.every((r) => r.endsAt.getTime() - r.startsAt.getTime() === 90 * 60_000 && r.status === 'draft' && r.capacity === 50)).toBe(true);
    // Others don't see drafts, on the page or in its list of dates.
    await member.get(`/events/${rows[1]!.slug}`).expect(404);
  });

  it('every two weeks, and chosen dates with the registration deadline and agenda moving with each date', async () => {
    const fortnightly = (await host.post('/events', eventInput({ title: 'Fortnightly Founders Circle', repeat: { kind: 'weekly', everyWeeks: 2, count: 2 } }, 20)).expect(201)).body as EventDetail;
    const gaps = fortnightly.dates.map((d) => Date.parse(d.startsAt) - Date.parse(fortnightly.startsAt));
    expect(gaps).toEqual([0, 14 * DAY, 28 * DAY]);
    expect(fortnightly.series).toMatchObject({ kind: 'weekly', everyWeeks: 2, total: 3 });

    const base = eventInput({ title: 'Investor Readiness Bootcamp' }, 12);
    const start = Date.parse(base.startsAt);
    const input = {
      ...base,
      registrationDeadline: new Date(start - DAY).toISOString(),
      agenda: [{ startsAt: new Date(start + 30 * 60_000).toISOString(), title: 'Pitch teardown' }],
      speakers: [{ name: 'Ngozi Adeyemi', title: 'Partner' }],
      repeat: { kind: 'dates', startsAt: [new Date(start + 9 * DAY + 3 * HOUR).toISOString(), new Date(start + 2 * DAY).toISOString()] },
    };
    const chosen = (await host.post('/events', input).expect(201)).body as EventDetail;
    expect(chosen.series).toMatchObject({ kind: 'dates', everyWeeks: null, total: 3 });
    // In date order, whatever order they were given in.
    expect(chosen.dates.map((d) => Date.parse(d.startsAt) - start)).toEqual([0, 2 * DAY, 9 * DAY + 3 * HOUR]);
    const last = (await host.get(`/events/${chosen.dates[2]!.id}`).expect(200)).body as EventDetail;
    expect(Date.parse(last.deadline!)).toBe(Date.parse(last.startsAt) - DAY);
    expect(Date.parse(last.agenda[0]!.startsAt)).toBe(Date.parse(last.startsAt) + 30 * 60_000);
    expect(last.speakers.map((sp) => sp.name)).toEqual(['Ngozi Adeyemi']);
    expect(last.online?.joinUrl).toBe(chosen.online?.joinUrl);

    // Chosen dates must be in the future and all different; a repeat needs at least one more date.
    const past = await host.post('/events', { ...base, repeat: { kind: 'dates', startsAt: [new Date(Date.now() - DAY).toISOString(), base.startsAt] } }).expect(422);
    expect(Object.keys(past.body.error.fields).sort()).toEqual(['repeat.startsAt.0', 'repeat.startsAt.1']);
    await host.post('/events', { ...base, repeat: { kind: 'weekly', count: 0 } }).expect(422);
    await host.post('/events', { ...base, repeat: { kind: 'weekly', count: 52 } }).expect(422);
    await host.post('/events', { ...base, repeat: { kind: 'weekly', everyWeeks: 9, count: 2 } }).expect(422);
  });

  it('publishing one date publishes the series; upcoming lists show only the next date, the calendar and the page every date', async () => {
    const first = (await staff.post('/events', eventInput({ title: 'Monday Market Briefing', repeat: { kind: 'weekly', count: 2 } }, 5)).expect(201)).body as EventDetail;
    const live = (await staff.post(`/events/${first.id}/submit`, {}).expect(200)).body as EventDetail;
    expect(live.status).toBe('published');
    expect(live.dates.map((d) => d.status)).toEqual(['published', 'published', 'published']);

    const shown = (await upcoming(member)).filter((e) => e.series?.id === first.series!.id);
    expect(shown.map((e) => e.id)).toEqual([first.id]);
    expect(shown[0]!.series).toMatchObject({ kind: 'weekly', total: 3, upcoming: 3 });
    // A date range (this week, a month) and the calendar list every date in it.
    const range = (await upcoming(member, { when: 'all', from: new Date(Date.now()).toISOString(), to: new Date(Date.now() + 40 * DAY).toISOString() })).filter((e) => e.series?.id === first.series!.id);
    expect(range).toHaveLength(3);

    // Each date takes its own registrations. Registering for the second doesn't touch the first.
    const second = live.dates[1]!;
    await member.post(`/events/${second.id}/registrations`, {}).expect(200);
    const page = (await member.get(`/events/${first.slug}`).expect(200)).body as EventDetail;
    expect(page.viewer.status).toBeNull();
    expect(page.dates.map((d) => d.viewerStatus)).toEqual([null, 'registered', null]);
    expect(page.dates.every((d) => d.registrationOpen)).toBe(true);
    // "Events I registered for" shows the date they registered for, not the series' next one.
    expect((await upcoming(member, { mine: 'registered' })).filter((e) => e.series?.id === first.series!.id).map((e) => e.id)).toEqual([second.id]);
    // Other dates of the same event aren't offered as "related".
    expect((page.related ?? []).some((e) => e.series?.id === first.series!.id)).toBe(false);

    // When the first date has ended, the next one is the one listed.
    await t.db.update(s.events).set({ startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - HOUR) }).where(eq(s.events.id, first.id));
    const after = (await upcoming(member)).filter((e) => e.series?.id === first.series!.id);
    expect(after.map((e) => e.id)).toEqual([second.id]);
    expect(after[0]!.series).toMatchObject({ total: 3, upcoming: 2 });
    expect((await upcoming(member, { when: 'past' })).some((e) => e.id === first.id)).toBe(true);
  });

  it('cancelling one date lists the next; cancelling "this and later" tells each date’s registrants', async () => {
    const first = (await staff.post('/events', eventInput({ title: 'Thursday Policy Roundtable', repeat: { kind: 'weekly', count: 3 } }, 6)).expect(201)).body as EventDetail;
    const live = (await staff.post(`/events/${first.id}/submit`, {}).expect(200)).body as EventDetail;
    const [d1, d2, d3, d4] = live.dates as [EventDetail['dates'][number], EventDetail['dates'][number], EventDetail['dates'][number], EventDetail['dates'][number]];
    await member.post(`/events/${d3.id}/registrations`, {}).expect(200);

    await staff.post(`/events/${d1.id}/cancel`, { reason: 'The speaker is unwell this week.' }).expect(200);
    const listed = (await upcoming(member)).filter((e) => e.series?.id === first.series!.id);
    expect(listed.map((e) => e.id)).toEqual([d2.id]);
    expect(listed[0]!.series).toMatchObject({ total: 4, upcoming: 3 });

    const cancelled = (await staff.post(`/events/${d2.id}/cancel`, { reason: 'The series is ending early.', scope: 'series' }).expect(200)).body as EventDetail;
    expect(cancelled.dates.map((d) => !!d.cancelledAt)).toEqual([true, true, true, true]);
    expect(cancelled.series).toMatchObject({ upcoming: 0 });
    // With every date cancelled, the series still shows once (flagged), not four times.
    const allGone = (await upcoming(member)).filter((e) => e.series?.id === first.series!.id);
    expect(allGone.map((e) => e.id)).toEqual([d1.id]);
    expect(allGone[0]!.cancelledAt).toBeTruthy();
    // The member registered for the third date hears about that date.
    const notes = await t.db.select().from(s.notifications).where(and(eq(s.notifications.userId, member.id), eq(s.notifications.type, 'event_cancelled')));
    expect(notes).toHaveLength(1);
    void d4;
  });

  it('edits one date, or this and later dates: details are copied and times move by the same amount', async () => {
    const first = (await staff.post('/events', eventInput({ title: 'Saturday Coding Club', repeat: { kind: 'weekly', count: 3 } }, 8)).expect(201)).body as EventDetail;
    const live = (await staff.post(`/events/${first.id}/submit`, {}).expect(200)).body as EventDetail;
    const [d1, d2, d3, d4] = live.dates.map((d) => d.id) as [string, string, string, string];
    const before = await seriesRows(first.series!.id);

    // One date only.
    await staff.patch(`/events/${d2}`, { title: 'Saturday Coding Club: Demo Day' }).expect(200);
    expect((await seriesRows(first.series!.id)).map((r) => r.title)).toEqual(['Saturday Coding Club', 'Saturday Coding Club: Demo Day', 'Saturday Coding Club', 'Saturday Coding Club']);

    // This and later dates: the earlier date is left alone; an hour later and half an hour longer, each on its own day.
    const row2 = before[1]!;
    const edited = (
      await staff
        .patch(`/events/${d2}`, {
          scope: 'series',
          summary: 'Now with a guest mentor every week, for all levels.',
          capacity: 80,
          startsAt: new Date(row2.startsAt.getTime() + HOUR).toISOString(),
          endsAt: new Date(row2.endsAt.getTime() + HOUR + 30 * 60_000).toISOString(),
        })
        .expect(200)
    ).body as EventDetail;
    expect(edited.id).toBe(d2);
    const after = await seriesRows(first.series!.id);
    expect(after.map((r) => r.capacity)).toEqual([50, 80, 80, 80]);
    expect(after.map((r) => r.summary.startsWith('Now with'))).toEqual([false, true, true, true]);
    expect(after.map((r, i) => r.startsAt.getTime() - before[i]!.startsAt.getTime())).toEqual([0, HOUR, HOUR, HOUR]);
    expect(after.map((r) => r.endsAt.getTime() - r.startsAt.getTime())).toEqual([2 * HOUR, 2.5 * HOUR, 2.5 * HOUR, 2.5 * HOUR]);
    // The title change made to one date stays on that date.
    expect(after.map((r) => r.title)).toEqual(['Saturday Coding Club', 'Saturday Coding Club: Demo Day', 'Saturday Coding Club', 'Saturday Coding Club']);

    // If a later date can't take the change, nothing is changed anywhere.
    for (let i = 0; i < 3; i++) await (await createMember(t)).post(`/events/${d4}/registrations`, {}).expect(200);
    const refused = await staff.patch(`/events/${d3}`, { scope: 'series', capacity: 2 }).expect(409);
    expect(refused.body.error.message).toContain('3 members already hold a seat');
    expect((await seriesRows(first.series!.id)).map((r) => r.capacity)).toEqual([50, 80, 80, 80]);
    void d1;
  });

  it('a host’s series is reviewed once: the queue lists it once and the decision covers every date', async () => {
    const first = (await host.post('/events', eventInput({ title: 'Diaspora Mentoring Hour', repeat: { kind: 'weekly', count: 2 } }, 9)).expect(201)).body as EventDetail;
    // The host's own upcoming list shows the series once.
    const hosting = ((await host.get('/me/events').query({ role: 'hosting', limit: '50' }).expect(200)).body as Page<EventSummary>).items.filter((e) => e.series?.id === first.series!.id);
    expect(hosting.map((e) => e.id)).toEqual([first.id]);
    expect(hosting[0]!.series).toMatchObject({ total: 3, upcoming: 3 });

    const sent = (await host.post(`/events/${first.dates[1]!.id}/submit`, { note: 'Three sessions in all.' }).expect(200)).body as EventDetail;
    expect(sent.dates.map((d) => d.status)).toEqual(['pending_review', 'pending_review', 'pending_review']);
    const queue = ((await admin.get('/admin/events').query({ status: 'queue', limit: '100' }).expect(200)).body as Page<AdminEventRow>).items.filter((e) => e.series?.id === first.series!.id);
    expect(queue.map((e) => e.id)).toEqual([first.id]);
    expect(queue[0]!.series).toMatchObject({ kind: 'weekly', total: 3 });

    await admin.post(`/admin/events/${first.id}/review`, { decision: 'approve' }).expect(200);
    const rows = await seriesRows(first.series!.id);
    expect(rows.map((r) => r.status)).toEqual(['published', 'published', 'published']);
    expect(rows.every((r) => r.publishedAt && r.reviewedBy === admin.id)).toBe(true);
    // The host is told once, not once per date.
    const told = await t.db.select().from(s.notifications).where(and(eq(s.notifications.userId, host.id), eq(s.notifications.type, 'event_review_approved')));
    expect(told).toHaveLength(1);
    expect((await upcoming(member)).filter((e) => e.series?.id === first.series!.id).map((e) => e.id)).toEqual([first.id]);
  });

  it('adds dates to an event: a single event becomes a series; a host’s new dates on a live event wait for review', async () => {
    const single = (await staff.post('/events', eventInput({ title: 'AfCFTA Explained' }, 7)).expect(201)).body as EventDetail;
    expect(single.series).toBeNull();
    expect(single.dates).toEqual([]);
    await staff.post(`/events/${single.id}/submit`, {}).expect(200);
    await member.post(`/events/${single.id}/dates`, { kind: 'weekly', count: 1 }).expect(403);

    const weekly = (await staff.post(`/events/${single.id}/dates`, { kind: 'weekly', count: 2 }).expect(200)).body as EventDetail;
    expect(weekly.id).toBe(single.id);
    expect(weekly.series).toMatchObject({ kind: 'weekly', everyWeeks: 1, total: 3, upcoming: 3 });
    expect(weekly.dates.map((d) => Date.parse(d.startsAt) - Date.parse(single.startsAt))).toEqual([0, 7 * DAY, 14 * DAY]);
    // Staff with event.publish: the new dates are live straight away.
    expect(weekly.dates.map((d) => d.status)).toEqual(['published', 'published', 'published']);

    // More weekly dates carry on after the last one; a chosen date makes it a list of dates.
    const more = (await staff.post(`/events/${weekly.dates[1]!.id}/dates`, { kind: 'weekly', count: 1 }).expect(200)).body as EventDetail;
    expect(more.dates.map((d) => Date.parse(d.startsAt) - Date.parse(single.startsAt))).toEqual([0, 7 * DAY, 14 * DAY, 21 * DAY]);
    const extra = new Date(Date.parse(single.startsAt) + 3 * DAY).toISOString();
    const dup = await staff.post(`/events/${single.id}/dates`, { kind: 'dates', startsAt: [weekly.dates[1]!.startsAt] }).expect(422);
    expect(dup.body.error.fields['startsAt.0']).toContain('already has this date');
    const mixed = (await staff.post(`/events/${single.id}/dates`, { kind: 'dates', startsAt: [extra] }).expect(200)).body as EventDetail;
    expect(mixed.series).toMatchObject({ kind: 'dates', everyWeeks: null, total: 5 });
    expect(mixed.dates[1]!.startsAt).toBe(extra);

    // A host without event.publish: new dates on a live event go to review; the live date stays live.
    const hosted = (await host.post('/events', eventInput({ title: 'Grant Writing Surgery' }, 11)).expect(201)).body as EventDetail;
    await host.post(`/events/${hosted.id}/submit`, {}).expect(200);
    await host.post(`/events/${hosted.id}/dates`, { kind: 'weekly', count: 1 }).expect(409);
    await admin.post(`/admin/events/${hosted.id}/review`, { decision: 'approve' }).expect(200);
    const added = (await host.post(`/events/${hosted.id}/dates`, { kind: 'weekly', count: 2 }).expect(200)).body as EventDetail;
    expect(added.dates.map((d) => d.status)).toEqual(['published', 'pending_review', 'pending_review']);
    // Members see only the live date until the new ones are approved.
    const seen = (await member.get(`/events/${hosted.slug}`).expect(200)).body as EventDetail;
    expect(seen.dates.map((d) => d.status)).toEqual(['published']);
    expect(seen.series).toMatchObject({ total: 1, upcoming: 1 });
    await admin.post(`/admin/events/${added.dates[1]!.id}/review`, { decision: 'approve' }).expect(200);
    expect(((await member.get(`/events/${hosted.slug}`).expect(200)).body as EventDetail).dates).toHaveLength(3);
  });

  it('deletes one draft date or every draft date of the series', async () => {
    const first = (await host.post('/events', eventInput({ title: 'Draft Series To Delete', repeat: { kind: 'weekly', count: 3 } }, 14)).expect(201)).body as EventDetail;
    await host.delete(`/events/${first.dates[3]!.id}`).expect(204);
    expect(await seriesRows(first.series!.id)).toHaveLength(3);
    await member.delete(`/events/${first.id}?scope=series`).expect(404);
    await host.delete(`/events/${first.dates[1]!.id}?scope=series`).expect(204);
    expect(await seriesRows(first.series!.id)).toHaveLength(0);
  });
});

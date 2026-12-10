import { and, eq, sql } from 'drizzle-orm';
import { COMPETITION_DEFAULTS } from '@chartermission/contracts';
import { createMember, createTestApp, s, type TestApp } from '../helpers.js';
import { HOUR, insertEvent, insertRegistration } from '../events/event-helpers.js';
import { SettingsService } from '../../src/infra/settings.service.js';
import { EarningEvents } from '../../src/competition/earning.events.js';

const MIN = 60_000;

describe('Event registration, automatic attendance and hosting points (CM-MP-002)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  async function pts(userId: string, action: string): Promise<number> {
    const [row] = await t.db
      .select({ n: sql<number>`coalesce(sum(${s.pointEntries.points}), 0)::int` })
      .from(s.pointEntries)
      .where(and(eq(s.pointEntries.userId, userId), eq(s.pointEntries.action, action)));
    return row!.n;
  }

  it('registering (seat or waitlist) scores; cancelling before the start takes it back', async () => {
    const host = await createMember(t);
    const ev = await insertEvent(t, host.id, { startsAt: new Date(Date.now() + 48 * HOUR), capacity: 1 });
    const a = await createMember(t);
    const b = await createMember(t);
    await a.post(`/events/${ev.id}/registrations`, {}).expect(200);
    const w = await b.post(`/events/${ev.id}/registrations`, {}).expect(200);
    expect(w.body.status).toBe('waitlisted');
    expect(await pts(a.id, 'event_register')).toBe(2);
    expect(await pts(b.id, 'event_register')).toBe(2);
    await a.delete(`/events/${ev.id}/registrations/me`).expect(200);
    expect(await pts(a.id, 'event_register')).toBe(0);
    // Registering again pays again, never more than once at a time.
    await a.post(`/events/${ev.id}/registrations`, {}).expect(200);
    expect(await pts(a.id, 'event_register')).toBe(2);
  });

  it('online: Join while the event is open checks the member in (idempotent) and the event page says so', async () => {
    const host = await createMember(t);
    const ev = await insertEvent(t, host.id, { startsAt: new Date(Date.now() - 10 * MIN) });
    const m = await createMember(t);
    await insertRegistration(t, ev.id, m.id);
    const detail = await m.get(`/events/${ev.id}`).expect(200);
    expect(detail.body.viewer.checkIn).toEqual({ open: true, mode: 'join', joinChecksIn: true });

    const first = await m.post(`/events/${ev.id}/check-in`).expect(200);
    expect(first.body).toMatchObject({ attended: true, points: 20 });
    const again = await m.post(`/events/${ev.id}/check-in`).expect(200);
    expect(again.body).toEqual(first.body);
    const [reg] = await t.db.select().from(s.eventRegistrations).where(and(eq(s.eventRegistrations.eventId, ev.id), eq(s.eventRegistrations.userId, m.id)));
    expect(reg).toMatchObject({ status: 'attended', attendedVia: 'click' });
    expect(await pts(m.id, 'event_attend')).toBe(20);

    const stranger = await createMember(t);
    await stranger.post(`/events/${ev.id}/check-in`).expect(409);
    const strangerView = await stranger.get(`/events/${ev.id}`).expect(200);
    expect(strangerView.body.viewer.checkIn.open).toBe(false);
  });

  it('check-in is refused outside the window, and when self check-in is off for the format', async () => {
    const host = await createMember(t);
    const m = await createMember(t);
    const early = await insertEvent(t, host.id, { startsAt: new Date(Date.now() + 2 * HOUR) });
    await insertRegistration(t, early.id, m.id);
    const tooEarly = await m.post(`/events/${early.id}/check-in`).expect(412);
    expect(tooEarly.body.error.message).toMatch(/opens 15 minutes before/);
    expect((await m.get(`/events/${early.id}`).expect(200)).body.viewer.checkIn.open).toBe(false);

    // Opens 15 minutes before the start.
    const soon = await insertEvent(t, host.id, { startsAt: new Date(Date.now() + 10 * MIN) });
    await insertRegistration(t, soon.id, m.id);
    await m.post(`/events/${soon.id}/check-in`).expect(200);

    // Closes 30 minutes after the end.
    const late = await insertEvent(t, host.id, { startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - 40 * MIN) });
    await insertRegistration(t, late.id, m.id);
    const tooLate = await m.post(`/events/${late.id}/check-in`).expect(412);
    expect(tooLate.body.error.message).toMatch(/closed/);

    // In person: "I'm here", unless the setting is off.
    const inPerson = await insertEvent(t, host.id, { startsAt: new Date(Date.now() - 5 * MIN) });
    await t.db.update(s.events).set({ format: 'in_person', venueName: 'Hub', venueCity: 'Lagos', countryCode: 'NG' }).where(eq(s.events.id, inPerson.id));
    await insertRegistration(t, inPerson.id, m.id);
    expect((await m.get(`/events/${inPerson.id}`).expect(200)).body.viewer.checkIn).toEqual({ open: true, mode: 'here', joinChecksIn: false });
    const settings = t.app.get(SettingsService);
    await settings.set('competition', { ...COMPETITION_DEFAULTS, attendance: { ...COMPETITION_DEFAULTS.attendance, inPersonSelfCheckIn: false } }, null);
    expect((await m.get(`/events/${inPerson.id}`).expect(200)).body.viewer.checkIn).toEqual({ open: false, mode: null, joinChecksIn: false });
    await m.post(`/events/${inPerson.id}/check-in`).expect(412);
    await settings.set('competition', COMPETITION_DEFAULTS, null);
    await m.post(`/events/${inPerson.id}/check-in`).expect(200);
  });

  it('host marking pays attendance, un-marking takes it back, and the host earns once the event has ended with attendees', async () => {
    const host = await createMember(t);
    const ev = await insertEvent(t, host.id, { startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - HOUR) });
    const m = await createMember(t);
    await insertRegistration(t, ev.id, m.id);
    await host.put(`/events/${ev.id}/registrations/${m.id}/attendance`, { attended: true }).expect(200);
    expect(await pts(m.id, 'event_attend')).toBe(20);
    expect(await pts(host.id, 'event_host')).toBe(100);
    const [reg] = await t.db.select().from(s.eventRegistrations).where(and(eq(s.eventRegistrations.eventId, ev.id), eq(s.eventRegistrations.userId, m.id)));
    expect(reg!.attendedVia).toBe('host');

    await host.put(`/events/${ev.id}/registrations/${m.id}/attendance`, { attended: false }).expect(200);
    expect(await pts(m.id, 'event_attend')).toBe(0);
    await host.put(`/events/${ev.id}/registrations/${m.id}/attendance`, { attended: true }).expect(200);
    expect(await pts(m.id, 'event_attend')).toBe(20);
    // The host is paid once.
    expect(await pts(host.id, 'event_host')).toBe(100);
  });

  it('the maintenance sweep pays hosts and linked speakers of ended events with attendees', async () => {
    const host = await createMember(t);
    const speaker = await createMember(t);
    const m = await createMember(t);
    const ev = await insertEvent(t, host.id, { startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - HOUR) });
    await t.db.insert(s.eventSpeakers).values({ eventId: ev.id, position: 0, name: speaker.name, memberId: speaker.id });
    await insertRegistration(t, ev.id, m.id, 'attended');
    const empty = await insertEvent(t, host.id, { startsAt: new Date(Date.now() - 3 * HOUR), endsAt: new Date(Date.now() - HOUR) });
    await insertRegistration(t, empty.id, m.id, 'registered');

    const earning = t.app.get(EarningEvents);
    await earning.sweepHosts();
    await earning.sweepHosts();
    expect(await pts(host.id, 'event_host')).toBe(100);
    expect(await pts(speaker.id, 'event_host')).toBe(100);
  });
});

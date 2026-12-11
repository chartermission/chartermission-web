import { eq } from 'drizzle-orm';
import { COMPETITION_DEFAULTS, type CompetitionSettings } from '@chartermission/contracts';
import { createMember, s, type TestApp } from '../helpers.js';
import { SettingsService } from '../../src/infra/settings.service.js';
import { LeaderboardService } from '../../src/competition/leaderboard.service.js';

/** Shared setup for the boards / cycle / admin competition tests. */

export async function setCompetition(t: TestApp, patch: (c: CompetitionSettings) => CompetitionSettings = (c) => c) {
  await t.app.get(SettingsService).set('competition', patch(structuredClone(COMPETITION_DEFAULTS)), null);
  t.app.get(SettingsService).clearCache();
  t.app.get(LeaderboardService).clearCache();
}

/** A member who meets every board rule: old account, verified email, profile at 50% (no files needed). */
export async function eligibleMember(
  t: TestApp,
  opts: { name?: string; chapterId?: string | null; countryCode?: string; verified?: boolean; roles?: string[]; admin?: boolean } = {},
) {
  const m = await createMember(t, { name: opts.name, countryCode: opts.countryCode, roles: opts.roles, admin: opts.admin });
  await t.db
    .update(s.users)
    .set({ createdAt: new Date('2026-01-01T00:00:00Z'), verifiedAt: opts.verified ? new Date() : null })
    .where(eq(s.users.id, m.id));
  // headline 10 + bio 10 + country 5 + city 4 + organisation 6 + skills 8 + sectors 7 = 50
  await t.db
    .update(s.memberProfiles)
    .set({ headline: 'Builder', bio: 'About me', city: 'Lagos', organisation: 'Acme', homeChapterId: opts.chapterId ?? null })
    .where(eq(s.memberProfiles.userId, m.id));
  const [skill] = await t.db.select().from(s.skills).limit(1);
  const [sector] = await t.db.select().from(s.sectors).limit(1);
  await t.db.insert(s.profileSkills).values({ userId: m.id, itemId: skill!.id });
  await t.db.insert(s.profileSectors).values({ userId: m.id, itemId: sector!.id });
  return m;
}

export async function twoChapters(t: TestApp) {
  const rows = await t.db.select({ id: s.chapters.id, slug: s.chapters.slug }).from(s.chapters).limit(2);
  return [rows[0]!, rows[1]!] as const;
}

export const at = (iso: string) => new Date(iso);

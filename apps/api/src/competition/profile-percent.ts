import { sql, type SQL } from 'drizzle-orm';
import { PROFILE_COMPLETENESS_WEIGHTS, type ProfileCompletenessField } from '@chartermission/contracts';
import type { Db } from '../db/db.module.js';

/**
 * Profile completeness in SQL, for board eligibility. Mirrors `completeness()` in
 * profiles/profiles.service.ts (same weights, same "done" rules: intro video only once it is clean)
 * so a member sees the same percent on their profile as the boards use. Computed on the fly for the
 * members who have points in the period (indexed EXISTS lookups), so there is no cached column to
 * keep in step with profile edits.
 *
 * `mp` must be the alias of member_profiles in the surrounding query.
 */
const DONE: Record<ProfileCompletenessField, SQL> = {
  avatar: sql`mp.avatar_file_id is not null`,
  headline: sql`coalesce(mp.headline, '') <> ''`,
  bio: sql`coalesce(mp.bio, '') <> ''`,
  experience: sql`exists (select 1 from profile_experiences x where x.user_id = mp.user_id)`,
  introVideo: sql`exists (select 1 from files f where f.id = mp.intro_video_file_id and f.scan_status = 'clean')`,
  cover: sql`mp.cover_file_id is not null`,
  skills: sql`exists (select 1 from profile_skills x where x.user_id = mp.user_id)`,
  sectors: sql`exists (select 1 from profile_sectors x where x.user_id = mp.user_id)`,
  interests: sql`exists (select 1 from profile_interests x where x.user_id = mp.user_id)`,
  languages: sql`exists (select 1 from profile_languages x where x.user_id = mp.user_id)`,
  country: sql`coalesce(mp.country_code, '') <> ''`,
  city: sql`coalesce(mp.city, '') <> ''`,
  organisation: sql`coalesce(mp.organisation, '') <> ''`,
};

export function profilePercentSql(): SQL<number> {
  const entries = Object.entries(PROFILE_COMPLETENESS_WEIGHTS) as [ProfileCompletenessField, number][];
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (!total) return sql<number>`100`;
  const parts = entries.map(([k, w]) => sql`(case when ${DONE[k]} then ${sql.raw(String(w))} else 0 end)`);
  return sql<number>`round((${sql.join(parts, sql` + `)}) * 100.0 / ${sql.raw(String(total))})::int`;
}

/** Completeness percent for these members. */
export async function profilePercents(db: Db, userIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!userIds.length) return out;
  const rows = await db.execute<{ user_id: string; pct: number }>(
    sql`select mp.user_id, ${profilePercentSql()} as pct from member_profiles mp where mp.user_id in (${sql.join(
      userIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`,
  );
  for (const r of rows.rows) out.set(r.user_id, Number(r.pct));
  return out;
}

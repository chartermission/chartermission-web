import { and, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { MemberHonours } from '@chartermission/contracts';
import type { Db } from '../db/db.module.js';
import { statusAwards } from '../db/schema.js';

/**
 * Gold frame / gold ring per member: live (started, not ended, not revoked) status_awards rows.
 * One indexed query per batch. Kept outside StatusesService so MembersService (core) can call it
 * without depending on the competition module. Members with neither are left out of the map.
 */
export async function loadHonours(db: Db, userIds: string[], now = new Date()): Promise<Map<string, MemberHonours>> {
  const out = new Map<string, MemberHonours>();
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return out;
  const rows = await db
    .select({ userId: statusAwards.userId, kind: statusAwards.kind })
    .from(statusAwards)
    .where(
      and(
        inArray(statusAwards.userId, ids),
        inArray(statusAwards.kind, ['gold_frame', 'gold_ring']),
        isNull(statusAwards.revokedAt),
        lte(statusAwards.startsAt, now),
        or(isNull(statusAwards.endsAt), gt(statusAwards.endsAt, now)),
      ),
    )
    .groupBy(statusAwards.userId, statusAwards.kind)
    .orderBy(sql`1`);
  for (const r of rows) {
    const h = out.get(r.userId) ?? { goldFrame: false, goldRing: false };
    if (r.kind === 'gold_frame') h.goldFrame = true;
    if (r.kind === 'gold_ring') h.goldRing = true;
    out.set(r.userId, h);
  }
  return out;
}

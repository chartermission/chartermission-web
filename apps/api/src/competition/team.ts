import { sql, type SQL } from 'drizzle-orm';
import { ADMIN_SIGNIN_ROLES } from '../core/permissions.js';

/**
 * "Team" for the competition (CM-MP-002: team members show as "Team" and never compete):
 * the staff flag, or any role that opens the admin console (moderator, platform admin,
 * super admin, ambassador manager), even when the staff flag was never set.
 * `u` is the SQL alias of the users table.
 */
export function teamSql(u = 'u'): SQL {
  const roles = sql.join(ADMIN_SIGNIN_ROLES.map((r) => sql`${r}`), sql`, `);
  return sql`(${sql.raw(u)}.is_staff or exists (select 1 from user_roles tur join roles tr on tr.id = tur.role_id where tur.user_id = ${sql.raw(u)}.id and tr.key in (${roles})))`;
}

import type { CompetitionSettings, LeaderboardPeriod } from '@chartermission/contracts';
import { addDays, competitionDay } from './points.service.js';

/**
 * Week and month arithmetic for the boards and the cycle. Everything works on competition days
 * (YYYY-MM-DD in settings.timeZone), the same days point_entries.day holds, so a period is just
 * an inclusive day range and needs no time-zone maths in SQL.
 */

export type PeriodKind = 'week' | 'month';

/** An inclusive day range. `all` has no bounds. */
export type PeriodRange = { period: LeaderboardPeriod; key: string | null; start: string | null; end: string | null };

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO weekday of a day: 1 = Monday … 7 = Sunday. */
export function isoWeekday(day: string): number {
  return ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

/** "2027-W03": the ISO week a day falls in. */
export function isoWeekKey(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (isoWeekday(day) - 1) + 3); // the Thursday decides the ISO year
  const year = d.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((d.getTime() - jan1) / 86_400_000 / 7) + 1;
  return `${year}-W${pad(week)}`;
}

/** Monday of an ISO week. */
function isoWeekMonday(year: number, week: number): string {
  const jan4 = `${year}-01-04`;
  const monday1 = addDays(jan4, -(isoWeekday(jan4) - 1));
  return addDays(monday1, (week - 1) * 7);
}

/** First day of the week `day` is in, for weeks starting on `weekStartsOn` (1 = Monday … 7 = Sunday). */
export function weekStart(day: string, weekStartsOn: number): string {
  return addDays(day, -((isoWeekday(day) - weekStartsOn + 7) % 7));
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function monthEnd(day: string): string {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** The week starting on `start` (a week start day). Its key is the ISO week of that day. */
export function weekRange(start: string): PeriodRange {
  return { period: 'week', key: isoWeekKey(start), start, end: addDays(start, 6) };
}

export function monthRange(day: string): PeriodRange {
  return { period: 'month', key: day.slice(0, 7), start: monthStart(day), end: monthEnd(day) };
}

export const ALL_TIME: PeriodRange = { period: 'all', key: null, start: null, end: null };

/** The current week, month or all time. */
export function currentRange(period: LeaderboardPeriod, cfg: CompetitionSettings, now = new Date()): PeriodRange {
  const today = competitionDay(now, cfg.timeZone);
  if (period === 'week') return weekRange(weekStart(today, cfg.schedule.weekStartsOn));
  if (period === 'month') return monthRange(today);
  return ALL_TIME;
}

/** The week or month a key names ("2027-W03", "2027-03"), or null when it doesn't parse. */
export function rangeForKey(key: string, cfg: CompetitionSettings): PeriodRange | null {
  const w = /^(\d{4})-W(\d{2})$/.exec(key);
  if (w) {
    const week = Number(w[2]);
    if (week < 1 || week > 53) return null;
    const start = addDays(isoWeekMonday(Number(w[1]), week), cfg.schedule.weekStartsOn - 1);
    return weekRange(start);
  }
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (m) {
    const month = Number(m[2]);
    if (month < 1 || month > 12) return null;
    return monthRange(`${m[1]}-${m[2]}-01`);
  }
  return null;
}

/** The last finished week and month (what the cycle locks). */
export function previousRanges(cfg: CompetitionSettings, now = new Date()): { week: PeriodRange; month: PeriodRange } {
  const today = competitionDay(now, cfg.timeZone);
  const thisWeek = weekStart(today, cfg.schedule.weekStartsOn);
  return { week: weekRange(addDays(thisWeek, -7)), month: monthRange(addDays(monthStart(today), -1)) };
}

/** `from` plus n working days (Monday to Friday), keeping the time of day. */
export function addWorkingDays(from: Date, n: number): Date {
  const d = new Date(from);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

/** "Mar 2027" for a month key. */
export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

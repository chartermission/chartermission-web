import Link from "next/link";
import type { CompetitionMe, StatusAwardView } from "@chartermission/contracts";
import { Icon } from "@chartermission/ui";
import { apiGet } from "@/lib/api/server";
import { getT } from "@/i18n/server";
import { StatusChips } from "./parts";

/**
 * Under the profile name: the member's competition statuses (Top Voice, Top 10, Podium, Member of
 * the Month, Chapter Top Voice, and permanent stamps such as "Top Voice · Mar 2027"). On your own
 * profile, your level too, linking to the leaderboard. Renders nothing when there is nothing to show.
 */
export async function ProfileStatuses({ handle, self }: { handle: string; self: boolean }) {
  const [statuses, me, t] = await Promise.all([
    apiGet<StatusAwardView[]>(`/competition/members/${encodeURIComponent(handle)}/statuses`).catch(() => [] as StatusAwardView[]),
    self ? apiGet<CompetitionMe>("/competition/me").catch(() => null) : null,
    getT(),
  ]);
  const level = me?.enabled ? me.level.current : null;
  if (!level && !statuses.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {level && (
        <Link
          href="/leaderboard"
          className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-sm font-medium text-body ring-1 ring-line ring-inset hover:bg-primary-tint-2"
        >
          <Icon name="target" size={14} className="text-primary" />
          {t("Level: {level}", { level: t(level.name) })}
        </Link>
      )}
      <StatusChips statuses={statuses} />
    </div>
  );
}

"use client";

import { useState } from "react";
import type { Leaderboard, LeaderboardRow, TierKey } from "@chartermission/contracts";
import { Button, Icon, Panel } from "@chartermission/ui";
import { errorMessage } from "@/components/social/error-message";
import { api } from "@/lib/api/client";
import { useT } from "@/i18n/client";
import { LeaderboardRowView } from "./parts";

const PAGE = 50;

/**
 * The ranked rows, with the viewer's own row pinned above them when it isn't on the page, and
 * "Show more" for the next 50 (GET /competition/leaderboard with an offset).
 */
export function LeaderboardList({
  initial,
  query,
  tierNames,
}: {
  initial: Leaderboard;
  query: { board: string; period: string; scope: string; scopeId?: string };
  tierNames?: Partial<Record<TierKey, string>>;
}) {
  const t = useT();
  const [rows, setRows] = useState<LeaderboardRow[]>(initial.rows);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const more = rows.length < initial.total;
  // The pinned row goes once the viewer's own row has loaded into the list.
  const pinned = initial.me && !rows.some((row) => row.isMe) ? initial.me : null;

  async function loadMore() {
    setBusy(true);
    setError(null);
    try {
      const next = await api<Leaderboard>("/competition/leaderboard", {
        query: { ...query, periodKey: initial.periodKey ?? undefined, limit: PAGE, offset: rows.length },
      });
      setRows((current) => [...current, ...next.rows.filter((row) => !current.some((c) => c.member.id === row.member.id))]);
      setAnnouncement(t("{count} more members loaded.", { count: next.rows.length }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {pinned && (
        <section aria-label={t("Your position")}>
          <LeaderboardRowView row={pinned} tierNames={tierNames} pinned />
        </section>
      )}
      <Panel className="overflow-hidden p-0">
        <ol aria-label={t("Ranking")} className="flex flex-col divide-y divide-line">
          {rows.map((row) => (
            <li key={row.member.id} aria-current={row.isMe ? "true" : undefined}>
              <LeaderboardRowView row={row} tierNames={tierNames} />
            </li>
          ))}
        </ol>
        {(more || error) && (
          <div className="flex flex-col items-center gap-2 border-t border-line p-3">
            {error && (
              <p role="alert" className="flex items-center gap-1.5 text-sm text-error">
                <Icon name="alert" size={16} />
                {error}
              </p>
            )}
            {more && (
              <Button variant="ghost" size="small" onClick={loadMore} disabled={busy} aria-busy={busy || undefined}>
                {busy ? t("Loading…") : t("Show more")}
              </Button>
            )}
          </div>
        )}
      </Panel>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

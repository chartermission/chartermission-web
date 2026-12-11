"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AdminPeriodRow, Country, Leaderboard, LeaderboardBoard, LeaderboardPeriod, LeaderboardRow, LeaderboardScope } from "@chartermission/contracts";
import { Button, Chip, FilterSelect, SegmentedControl, cn } from "@chartermission/ui";
import { ChapterFilter } from "@/components/chapter-picker";
import { EmptyState, LoadError } from "@/components/states";
import { DateTime } from "@/components/time";
import { useIntlTag, useT } from "@/i18n/client";
import { api, errorMessage } from "@/lib/api/client";
import { BOARD_LABELS, PERIOD_LABELS, PERIOD_STATUS_CHIP, SCOPE_LABELS, TIER_TONE, periodLabel, type Loaded } from "@/lib/competition";
import { MemberCell } from "./member-cell";

export type LeaderboardFilters = {
  board: LeaderboardBoard;
  period: LeaderboardPeriod;
  scope: LeaderboardScope;
  scopeId?: string;
  periodKey?: string;
};

function search(filters: LeaderboardFilters): string {
  const qs = new URLSearchParams();
  if (filters.board !== "overall") qs.set("board", filters.board);
  if (filters.period !== "month") qs.set("period", filters.period);
  if (filters.scope !== "africa") qs.set("scope", filters.scope);
  if (filters.scope !== "africa" && filters.scopeId) qs.set("scopeId", filters.scopeId);
  if (filters.period !== "all" && filters.periodKey) qs.set("periodKey", filters.periodKey);
  const s = qs.toString();
  return s ? `?${s}` : "";
}

/** Ranked rows with tier, level and home chapter. */
export function LeaderboardTable({ rows, caption, className }: { rows: LeaderboardRow[]; caption: string; className?: string }) {
  const numbers = new Intl.NumberFormat(useIntlTag());
  return (
    <div className={cn("overflow-x-auto", className)}>
      <table className="w-full min-w-[640px] table-fixed border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col className="w-[56px]" />
          <col />
          <col className="w-[96px]" />
          <col className="w-[120px]" />
          <col className="w-[180px]" />
          <col className="w-[96px]" />
        </colgroup>
        <thead className="bg-muted text-label text-secondary uppercase">
          <tr>
            <th scope="col" className="py-2.5 ps-4 pe-2 text-end font-semibold">
              Rank
            </th>
            <th scope="col" className="px-2 py-2.5 text-start font-semibold">
              Member
            </th>
            <th scope="col" className="px-2 py-2.5 text-start font-semibold">
              Tier
            </th>
            <th scope="col" className="px-2 py-2.5 text-start font-semibold">
              Level
            </th>
            <th scope="col" className="px-2 py-2.5 text-start font-semibold">
              Home chapter
            </th>
            <th scope="col" className="py-2.5 ps-2 pe-4 text-end font-semibold">
              Points
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.rank}-${row.member.id}`} className="h-14 border-t border-line">
              <td className="py-2 ps-4 pe-2 text-end font-semibold text-secondary tabular-nums">{row.rank}</td>
              <td className="px-2 py-2">
                <MemberCell member={row.member} />
              </td>
              <td className="px-2 py-2">
                {row.tier ? (
                  <Chip tone={TIER_TONE[row.tier]} className="px-2! py-0.5! text-xs!">
                    {row.tier}
                  </Chip>
                ) : (
                  <span className="text-secondary">—</span>
                )}
              </td>
              <td className="truncate px-2 py-2 text-body">{row.level.name}</td>
              <td className="truncate px-2 py-2 text-body" dir="auto">
                {row.chapter?.name ?? <span className="text-secondary">—</span>}
              </td>
              <td className="py-2 ps-2 pe-4 text-end font-semibold text-ink tabular-nums">{numbers.format(row.points)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Leaderboards (GET /admin/competition/leaderboard), filtered from the URL. Past weeks and months
 * come from the periods list; their results are the locked snapshot.
 */
export function LeaderboardBrowser({
  filters,
  result,
  countries,
  periods,
  pageSize,
}: {
  filters: LeaderboardFilters;
  /** null when a chapter or country still has to be chosen. */
  result: Loaded<Leaderboard> | null;
  countries: Country[];
  periods: AdminPeriodRow[];
  pageSize: number;
}) {
  const t = useT();
  const tag = useIntlTag();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [more, setMore] = useState<LeaderboardRow[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const navigate = (next: LeaderboardFilters) => startNavigation(() => router.push(`/competition/leaderboards${search(next)}`, { scroll: false }));
  const set = (part: Partial<LeaderboardFilters>) => navigate({ ...filters, ...part });

  const board = result?.ok ? result.data : null;
  const rows = board ? [...board.rows, ...more] : [];

  async function loadMore() {
    if (!board) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api<Leaderboard>("/admin/competition/leaderboard", {
        query: {
          board: filters.board,
          period: filters.period,
          scope: filters.scope,
          scopeId: filters.scope === "africa" ? undefined : filters.scopeId,
          periodKey: filters.period === "all" ? undefined : filters.periodKey,
          limit: pageSize,
          offset: rows.length,
        },
      });
      setMore((list) => [...list, ...page.rows]);
    } catch (e) {
      setMoreError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  const countryOptions = [
    { value: "", label: t("Choose a country") },
    ...[...countries].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.code, label: c.name })),
  ];
  const periodOptions =
    filters.period === "all"
      ? []
      : [
          { value: "", label: filters.period === "week" ? t("This week") : t("This month") },
          ...periods
            .filter((p) => p.status !== "open" || p.periodKey === filters.periodKey)
            .map((p) => ({ value: p.periodKey, label: `${periodLabel(p.periodKey, tag, t)} · ${t(PERIOD_STATUS_CHIP[p.status].label)}` })),
        ];
  if (filters.periodKey && !periodOptions.some((o) => o.value === filters.periodKey)) periodOptions.push({ value: filters.periodKey, label: periodLabel(filters.periodKey, tag, t) });

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t("Choose a leaderboard")} aria-busy={navigating} className="flex flex-col gap-3 rounded-card border border-line bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl<LeaderboardBoard>
            label={t("Board")}
            size="small"
            value={filters.board}
            onChange={(b) => set({ board: b })}
            items={(Object.keys(BOARD_LABELS) as LeaderboardBoard[]).map((b) => ({ value: b, label: t(BOARD_LABELS[b]) }))}
          />
          <SegmentedControl<LeaderboardPeriod>
            label={t("Period")}
            size="small"
            value={filters.period}
            onChange={(p) => set({ period: p, periodKey: undefined })}
            items={(Object.keys(PERIOD_LABELS) as LeaderboardPeriod[]).map((p) => ({ value: p, label: t(PERIOD_LABELS[p]) }))}
          />
          {filters.period !== "all" && (
            <FilterSelect label={t("Which period")} options={periodOptions} value={filters.periodKey ?? ""} onChange={(e) => set({ periodKey: e.target.value || undefined })} />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl<LeaderboardScope>
            label={t("Scope")}
            size="small"
            value={filters.scope}
            onChange={(s) => set({ scope: s, scopeId: undefined })}
            items={(Object.keys(SCOPE_LABELS) as LeaderboardScope[]).map((s) => ({ value: s, label: t(SCOPE_LABELS[s]) }))}
          />
          {filters.scope === "chapter" && (
            <ChapterFilter value={filters.scopeId ?? null} allowAny={false} emptyText={t("Choose a chapter")} onChange={(id) => set({ scopeId: id ?? undefined })} />
          )}
          {filters.scope === "country" && (
            <FilterSelect label={t("Country")} options={countryOptions} value={filters.scopeId ?? ""} onChange={(e) => set({ scopeId: e.target.value || undefined })} />
          )}
        </div>
      </div>

      {result === null ? (
        <div className="rounded-card border border-line bg-card">
          <EmptyState icon="map-pin" title={filters.scope === "chapter" ? t("Choose a chapter") : t("Choose a country")}>
            {t("Pick one above to see its board.")}
          </EmptyState>
        </div>
      ) : !result.ok ? (
        <LoadError message={result.message} />
      ) : (
        <section aria-labelledby="board-title" className={cn("flex flex-col rounded-card border border-line bg-card transition-opacity", navigating && "opacity-80")}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="flex flex-col gap-0.5">
              <h2 id="board-title" className="text-h3 text-ink">
                {t("{board} · {scope}", { board: t(BOARD_LABELS[result.data.board]), scope: result.data.scopeName })}
              </h2>
              <p className="text-xs text-secondary">
                {result.data.period === "all" ? t("All time") : periodLabel(result.data.periodKey, tag, t)} · {t("{count} members ranked", { count: result.data.total })} ·{" "}
                {t("updated")} <DateTime iso={result.data.updatedAt} />
              </p>
            </div>
            {result.data.final ? <Chip tone="success">Final results</Chip> : <Chip tone="info">Live</Chip>}
          </div>
          {rows.length === 0 ? (
            <EmptyState icon="chart" title="Nobody ranks on this board yet">
              Members appear once they earn points and meet the eligibility rules.
            </EmptyState>
          ) : (
            <LeaderboardTable rows={rows} caption={t("Leaderboard, best first")} />
          )}
          {rows.length > 0 && rows.length < result.data.total && (
            <div className="flex flex-col items-center gap-2 border-t border-line px-4 py-3">
              {moreError && <p className="text-sm text-error">{moreError}</p>}
              <Button variant="secondary" size="small" disabled={loadingMore} aria-busy={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? t("Loading…") : t("Show more")}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

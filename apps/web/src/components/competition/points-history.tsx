"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { PointsAppealInput, type PointsBoard, type PointsEntryView, type PointsHistory } from "@chartermission/contracts";
import { Button, Icon, Panel, SegmentedControl, cn } from "@chartermission/ui";
import { FormAlert } from "@/components/auth/fields";
import { Dialog, closeDialog } from "@/components/social/dialog";
import { errorMessage } from "@/components/social/error-message";
import { EmptyState } from "@/components/social/skeletons";
import { toast } from "@/components/social/toast";
import { api, isApiError } from "@/lib/api/client";
import { useIntlTag, useT } from "@/i18n/client";
import { ACTION_LABELS, POINTS_BOARD_LABELS, signedPoints } from "./format";

const PAGE = 30;
const MIN = 10;
const MAX = 2000;

type Filter = PointsBoard | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "contributors", label: "Contributors" },
  { value: "referrers", label: "Referrers" },
  { value: "learners", label: "Learners" },
  { value: "presence", label: "Presence" },
];

/** "Monday 3 March" for a YYYY-MM-DD competition day. */
function dayLabel(intl: string, day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1)).toLocaleDateString(intl, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

/** POST /competition/history/:entryId/appeal — once per reversal. */
function AppealDialog({ entry, onClose, onAppealed }: { entry: PointsEntryView; onClose: () => void; onAppealed: (entry: PointsEntryView) => void }) {
  const t = useT();
  const id = useId();
  const [statement, setStatement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const length = statement.trim().length;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const parsed = PointsAppealInput.safeParse({ statement });
    if (!parsed.success) {
      setError(length < MIN ? t("Write at least {count} characters.", { count: MIN }) : t("Keep it under {count} characters.", { count: MAX }));
      return;
    }
    setBusy(true);
    setFormError(null);
    const form = event.currentTarget;
    try {
      await api(`/competition/history/${entry.id}/appeal`, { method: "POST", body: parsed.data });
      onAppealed({ ...entry, canAppeal: false, appeal: { status: "pending", note: null } });
      toast.success(t("Appeal sent. The team will review it and let you know."));
      closeDialog(form);
    } catch (e) {
      setBusy(false);
      if (isApiError(e) && e.fields?.statement) setError(e.fields.statement);
      else setFormError(errorMessage(e));
    }
  }

  return (
    <Dialog title={t("Appeal this reversal")} description={entry.reversalReason ? t("Reason given: {reason}", { reason: entry.reversalReason }) : undefined} onClose={onClose}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        {formError && <FormAlert tone="error">{formError}</FormAlert>}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor={`${id}-statement`} className="text-sm font-medium text-ink">
              Why should the points be given back?
            </label>
            <span aria-live="polite" className={cn("text-xs tabular-nums", length > MAX ? "text-error" : length > 0 && length < MIN ? "text-warning" : "text-secondary")}>
              {length}/{MAX}
            </span>
          </div>
          <textarea
            id={`${id}-statement`}
            rows={6}
            value={statement}
            onChange={(e) => {
              setStatement(e.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={[`${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ")}
            placeholder={t("Explain what happened. Include anything the team may have missed.")}
            className={cn(
              "w-full rounded-lg border bg-card px-3.5 py-3 text-sm text-ink placeholder:text-disabled focus:ring-[0.5px] focus:outline-none",
              error ? "border-error focus:ring-error" : "border-line hover:border-line-strong focus:border-primary focus:ring-primary",
            )}
          />
          {error && (
            <p id={`${id}-error`} className="text-xs text-error">
              {error}
            </p>
          )}
          <p id={`${id}-hint`} className="text-xs text-secondary">
            You can appeal each reversal once. A member of the team reviews it and you’ll be notified of the outcome.
          </p>
        </div>
        <div className="flex justify-end gap-2.5">
          <Button variant="secondary" onClick={(e) => closeDialog(e.currentTarget)}>
            {t("Cancel")}
          </Button>
          <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
            {busy ? t("Sending…") : t("Send appeal")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const APPEAL_STATUS: Record<NonNullable<PointsEntryView["appeal"]>["status"], { label: string; className: string }> = {
  pending: { label: "Appeal under review", className: "bg-warning-light text-primary-dark" },
  upheld: { label: "Appeal turned down", className: "bg-muted text-body" },
  overturned: { label: "Appeal accepted: points restored", className: "bg-success-light text-primary-light" },
};

function EntryRow({ entry, onAppeal }: { entry: PointsEntryView; onAppeal: (entry: PointsEntryView) => void }) {
  const t = useT();
  const negative = entry.points < 0;
  const capped = entry.requested > entry.points && !entry.reversal;
  const reason = entry.reason || t(ACTION_LABELS[entry.action]);
  return (
    <li className={cn("flex items-start gap-3 px-4 py-3.5 max-sm:px-3", entry.reversal && "bg-error-light/40")}>
      <span
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full",
          entry.reversal ? "bg-error-light text-error" : negative ? "bg-muted text-secondary" : "bg-primary-tint text-primary",
        )}
      >
        <Icon name={entry.reversal ? "repeat" : entry.action === "streak_bonus" ? "flame" : entry.action === "daily_visit" ? "home" : "plus"} size={16} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm text-ink">
          {entry.href ? (
            <Link href={entry.href} className="font-medium hover:underline">
              {reason}
            </Link>
          ) : (
            <span className="font-medium">{reason}</span>
          )}
        </p>
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-secondary">
          <span>{t(POINTS_BOARD_LABELS[entry.board])}</span>
          {capped && (
            <>
              <span aria-hidden="true">·</span>
              <span>{t("Daily cap: {points} of {requested} counted", { points: entry.points, requested: entry.requested })}</span>
            </>
          )}
        </p>
        {entry.reversal && (
          <p className="flex items-start gap-1.5 text-xs text-error">
            <Icon name="alert" size={14} className="mt-px shrink-0" />
            <span>{entry.reversalReason ? t("Reversed: {reason}", { reason: entry.reversalReason }) : t("Reversed")}</span>
          </p>
        )}
        {entry.appeal && (
          <p className="flex flex-col gap-0.5 text-xs">
            <span className={cn("w-fit rounded-full px-2 py-0.5 font-medium", APPEAL_STATUS[entry.appeal.status].className)}>{t(APPEAL_STATUS[entry.appeal.status].label)}</span>
            {entry.appeal.note && <span className="text-secondary">{entry.appeal.note}</span>}
          </p>
        )}
        {entry.canAppeal && !entry.appeal && (
          <button type="button" onClick={() => onAppeal(entry)} className="w-fit text-xs font-medium text-primary-light hover:underline">
            Appeal
          </button>
        )}
      </div>
      <span className={cn("shrink-0 text-md font-semibold tabular-nums", negative ? "text-error" : entry.points === 0 ? "text-secondary" : "text-primary")}>
        {signedPoints(entry.points)}
      </span>
    </li>
  );
}

/** The points ledger, newest first, grouped by day; filter by board and load more by cursor. */
export function PointsHistoryView({ initial }: { initial: PointsHistory }) {
  const t = useT();
  const intl = useIntlTag();
  const [filter, setFilter] = useState<Filter>("all");
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appealing, setAppealing] = useState<PointsEntryView | null>(null);

  async function load(nextFilter: Filter, after: string | null) {
    setBusy(true);
    setError(null);
    try {
      const page = await api<PointsHistory>("/competition/history", {
        query: { board: nextFilter === "all" ? undefined : nextFilter, cursor: after ?? undefined, limit: PAGE },
      });
      setItems((current) => (after ? [...current, ...page.items.filter((item) => !current.some((c) => c.id === item.id))] : page.items));
      setCursor(page.nextCursor);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function changeFilter(next: Filter) {
    setFilter(next);
    setItems([]);
    setCursor(null);
    void load(next, null);
  }

  // Group by competition day, keeping the API's order.
  const days: { day: string; entries: PointsEntryView[]; total: number }[] = [];
  for (const entry of items) {
    const last = days[days.length - 1];
    if (last && last.day === entry.day) {
      last.entries.push(entry);
      last.total += entry.points;
    } else days.push({ day: entry.day, entries: [entry], total: entry.points });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="max-w-full overflow-x-auto">
        <SegmentedControl label={t("Board")} items={FILTERS.map((f) => ({ value: f.value, label: t(f.label) }))} value={filter} onChange={changeFilter} />
      </div>
      <div aria-busy={busy || undefined} className={cn("flex flex-col gap-4 transition-opacity", busy && !items.length && "opacity-60")}>
        {days.map((group) => (
          <Panel key={group.day} className="overflow-hidden p-0">
            <h2 className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink max-sm:px-3">
              <span>{dayLabel(intl, group.day)}</span>
              <span className={cn("tabular-nums", group.total < 0 ? "text-error" : "text-secondary")}>{t("{points} points", { points: signedPoints(group.total) })}</span>
            </h2>
            <ul className="flex flex-col divide-y divide-line">
              {group.entries.map((entry) => (
                <EntryRow key={entry.id} entry={entry} onAppeal={setAppealing} />
              ))}
            </ul>
          </Panel>
        ))}
        {!items.length && !busy && !error && (
          <EmptyState icon="trending" title={filter === "all" ? "No points yet" : "No points on this board yet"}>
            Points appear here with the reason for each one as you post, comment, attend events and invite colleagues.
          </EmptyState>
        )}
        {error && (
          <p role="alert" className="flex items-center justify-center gap-1.5 text-sm text-error">
            <Icon name="alert" size={16} />
            {error}
          </p>
        )}
        {(cursor || error) && (
          <Button variant="secondary" className="self-center" onClick={() => load(filter, cursor)} disabled={busy} aria-busy={busy || undefined}>
            {busy ? t("Loading…") : cursor ? t("Load more") : t("Try again")}
          </Button>
        )}
        {busy && !items.length && (
          <p role="status" className="text-center text-sm text-secondary">
            {t("Loading…")}
          </p>
        )}
      </div>
      {appealing && (
        <AppealDialog
          entry={appealing}
          onClose={() => setAppealing(null)}
          onAppealed={(updated) => setItems((current) => current.map((item) => (item.id === updated.id ? updated : item)))}
        />
      )}
    </div>
  );
}

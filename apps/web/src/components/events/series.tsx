"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { AddEventDatesInput, EVENT_MAX_SERIES_DATES, EVENT_MAX_WEEK_INTERVAL, type EventDate, type EventDetail, type EventSummary } from "@chartermission/contracts";
import { Button, Chip, Icon, Panel, buttonClasses, cn } from "@chartermission/ui";
import { inputClasses } from "@/components/auth/fields";
import { Dialog, closeDialog } from "@/components/social/dialog";
import { ErrorNotice } from "@/components/social/errors";
import { toast } from "@/components/social/toast";
import { api, isApiError } from "@/lib/api/client";
import { LifecycleChip } from "./event-meta";
import { formatClock, formatDay, fromZonedInput, toZonedInput, zoneAbbreviation, zoneCity } from "./time";
import { useIntlTag, useT } from "@/i18n/client";
import type { Translate } from "@/i18n/translate";

/* Recurring events: the "repeats" chip on cards, the list of dates on the event page, and "Add dates" for hosts. */

/** "Weekly", "Every 2 weeks" or "4 dates". */
export function seriesLabel(t: Translate, series: NonNullable<EventSummary["series"]>): string {
  if (series.kind === "weekly") return series.everyWeeks && series.everyWeeks > 1 ? t("Every {count} weeks", { count: series.everyWeeks }) : t("Weekly");
  return t("{count} dates", { count: series.total });
}

/** Marks a card or page as one date of a recurring event. Nothing for an event that happens once. */
export function SeriesChip({ event, className }: { event: Pick<EventSummary, "series">; className?: string }) {
  const t = useT();
  if (!event.series || event.series.total < 2) return null;
  return (
    <Chip tone="neutral" className={cn("gap-1.5", className)}>
      <Icon name="repeat" size={14} />
      {seriesLabel(t, event.series)}
    </Chip>
  );
}

/** "Next of 6 dates" under a card's time, for series with more dates to come. */
export function SeriesNote({ event, className }: { event: Pick<EventSummary, "series" | "past" | "cancelledAt">; className?: string }) {
  const t = useT();
  const series = event.series;
  if (!series || event.past || event.cancelledAt || series.upcoming < 2) return null;
  return (
    <span className={cn("flex items-center gap-1.5 text-xs text-secondary", className)}>
      <Icon name="repeat" size={14} className="shrink-0" />
      {series.kind === "weekly"
        ? series.everyWeeks && series.everyWeeks > 1
          ? t("Every {count} weeks · {more} more dates", { count: series.everyWeeks, more: series.upcoming - 1 })
          : t("Every week · {more} more dates", { more: series.upcoming - 1 })
        : t("{more} more dates", { more: series.upcoming - 1 })}
    </span>
  );
}

function DateState({ date, current }: { date: EventDate; current: boolean }) {
  if (date.cancelledAt) return <Chip tone="error">Cancelled</Chip>;
  if (date.status !== "published" && date.status !== "archived") return <LifecycleChip status={date.status} />;
  if (date.viewerStatus === "registered" || date.viewerStatus === "attended") return <Chip tone="success">{date.past ? "Attended" : "Registered"}</Chip>;
  if (date.viewerStatus === "waitlisted") return <Chip tone="warning">On the waitlist</Chip>;
  if (date.past) return <Chip tone="neutral">Past</Chip>;
  if (current) return null;
  if (date.spotsLeft === 0) return <Chip tone="neutral">Full</Chip>;
  return null;
}

const COLLAPSED = 5;

/**
 * Every date of a recurring event, on the event page: the one being viewed is marked, the others
 * link to their own page, where members register for that date.
 */
export function SeriesDates({ event }: { event: EventDetail }) {
  const t = useT();
  const intl = useIntlTag();
  const [all, setAll] = useState(false);
  const series = event.series;
  if (!series || event.dates.length < 2) return null;
  // Collapsed: the date being viewed and the next ones to come.
  const current = event.dates.find((d) => d.id === event.id);
  const next = event.dates.filter((d) => !d.past && d.id !== event.id).slice(0, COLLAPSED - 1);
  const compact = [...(current ? [current] : []), ...next].sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  const shown = all ? event.dates : compact;
  return (
    <Panel aria-labelledby="series-heading" className="flex flex-col gap-3 p-5">
      <div className="flex flex-col gap-0.5">
        <h2 id="series-heading" className="flex items-center gap-2 text-h3 text-ink">
          <Icon name="repeat" size={18} className="text-secondary" />
          {series.kind === "weekly" ? (series.everyWeeks && series.everyWeeks > 1 ? t("Every {count} weeks", { count: series.everyWeeks }) : "Every week") : "All dates"}
        </h2>
        <p className="text-sm text-secondary">
          {t("{count} dates. Register for each one you want to attend.", { count: event.dates.length })} {t("Times are in {zoneCity} time.", { zoneCity: zoneCity(event.timezone) })}
        </p>
      </div>
      <ol className="flex flex-col">
        {shown.map((date) => {
          const current = date.id === event.id;
          const when = (
            <>
              <span className={cn("text-sm font-medium", date.cancelledAt ? "text-secondary line-through decoration-1" : "text-ink")}>{formatDay(date.startsAt, event.timezone, { intl })}</span>
              <span className="text-xs text-secondary">
                {formatClock(date.startsAt, event.timezone)}–{formatClock(date.endsAt, event.timezone)} {zoneAbbreviation(event.timezone, date.startsAt)}
              </span>
            </>
          );
          return (
            <li key={date.id} className={cn("relative flex items-center justify-between gap-3 border-t border-line py-2.5 first:border-t-0", current && "-mx-2 rounded-lg border-t-0 bg-primary-tint-2 px-2 [&+li]:border-t-0", date.past && !current && "opacity-70")}>
              {current ? (
                <span className="flex min-w-0 flex-col" aria-current="true">
                  {when}
                </span>
              ) : (
                <Link href={`/events/${date.slug}`} className="flex min-w-0 flex-col after:absolute after:inset-0 hover:underline">
                  {when}
                </Link>
              )}
              <span className="flex shrink-0 items-center gap-1.5">
                <DateState date={date} current={current} />
                {current ? <span className="text-xs font-medium text-primary">This date</span> : <Icon name="chevron-right" size={16} className="text-secondary rtl:rotate-180" />}
              </span>
            </li>
          );
        })}
      </ol>
      {event.dates.length > compact.length && (
        <button type="button" onClick={() => setAll(!all)} className="w-fit rounded-sm text-sm font-medium text-primary-light hover:underline">
          {all ? "Show fewer dates" : t("Show all {count} dates", { count: event.dates.length })}
        </button>
      )}
    </Panel>
  );
}

type Extra = { key: number; value: string };

/**
 * "Add dates" for hosts (POST /events/:id/dates): more weekly dates after the last one, or dates
 * they choose. The new dates copy the event as it is now.
 */
export function AddDatesDialog({ event, canPublishDirectly, onClose }: { event: EventDetail; canPublishDirectly: boolean; onClose: () => void }) {
  const t = useT();
  const intl = useIntlTag();
  const router = useRouter();
  const id = useId();
  const tz = event.timezone;
  const last = event.dates.length ? event.dates[event.dates.length - 1]!.startsAt : event.startsAt;
  const [kind, setKind] = useState<"weekly" | "dates">(event.series?.kind ?? "weekly");
  const [everyWeeks, setEveryWeeks] = useState(String(event.series?.everyWeeks ?? 1));
  const [count, setCount] = useState("4");
  const [extras, setExtras] = useState<Extra[]>([{ key: 1, value: "" }]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const clock = formatClock(event.startsAt, tz);
  const live = event.status === "published";

  async function submit(target: HTMLElement) {
    const problems: Record<string, string> = {};
    const body =
      kind === "weekly"
        ? { kind, everyWeeks: Number(everyWeeks) || 1, count: count.trim() === "" ? Number.NaN : Number(count) }
        : { kind, startsAt: extras.map((e) => (e.value ? (fromZonedInput(e.value, tz) ?? "") : "")) };
    const parsed = AddEventDatesInput.safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const path = issue.path.join(".");
        problems[path] ??= path === "count" ? t("Enter how many dates to add (1 to {max})", { max: EVENT_MAX_SERIES_DATES - 1 }) : path.startsWith("startsAt") ? "Pick the date and time" : issue.message;
      }
      setFields(problems);
      return;
    }
    setFields({});
    setBusy(true);
    setError(null);
    try {
      const before = event.dates.length || 1;
      const result = await api<EventDetail>(`/events/${event.id}/dates`, { method: "POST", body: parsed.data });
      const added = result.dates.length - before;
      toast.success(
        !live
          ? t("{count} dates added as drafts", { count: added })
          : canPublishDirectly
            ? t("{count} dates added. They are live.", { count: added })
            : t("{count} dates added. They are waiting for review.", { count: added }),
      );
      closeDialog(target);
      router.refresh();
    } catch (e) {
      if (isApiError(e, "VALIDATION_FAILED") && e.fields) setFields(e.fields);
      else setError(e);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add dates"
      description={
        live
          ? canPublishDirectly
            ? "The new dates copy this event as it is now and go live straight away. Each date takes its own registrations."
            : "The new dates copy this event as it is now. The team checks them before they are listed. Each date takes its own registrations."
          : "The new dates copy this event as it is now, as drafts. Each date takes its own registrations."
      }
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className={buttonClasses({ variant: "secondary" })} onClick={(e) => closeDialog(e.currentTarget)}>
            Cancel
          </button>
          <Button onClick={(e) => void submit(e.currentTarget)} disabled={busy}>
            {busy ? "Adding…" : "Add dates"}
          </Button>
        </>
      }
    >
      <fieldset className="flex gap-2">
        <legend className="sr-only">How to add dates</legend>
        {(["weekly", "dates"] as const).map((value) => (
          <label
            key={value}
            className={cn(
              "flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium has-focus-visible:ring-2 has-focus-visible:ring-primary-light/30",
              kind === value ? "border-primary bg-primary-tint-2 text-ink" : "border-line text-body hover:border-line-strong",
            )}
          >
            <input type="radio" name={`${id}-kind`} value={value} checked={kind === value} onChange={() => setKind(value)} className="sr-only" />
            <Icon name={value === "weekly" ? "repeat" : "calendar"} size={16} />
            {value === "weekly" ? "Every week" : "Dates I choose"}
          </label>
        ))}
      </fieldset>

      {kind === "weekly" ? (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-every`} className="text-sm font-medium text-ink">
                Repeats
              </label>
              <select id={`${id}-every`} value={everyWeeks} onChange={(e) => setEveryWeeks(e.target.value)} className={inputClasses(false, "cursor-pointer")}>
                {Array.from({ length: EVENT_MAX_WEEK_INTERVAL }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? t("Every week") : t("Every {count} weeks", { count: n })}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-count`} className="text-sm font-medium text-ink">
                Dates to add
              </label>
              <input
                id={`${id}-count`}
                type="number"
                min={1}
                max={EVENT_MAX_SERIES_DATES - 1}
                inputMode="numeric"
                value={count}
                onChange={(e) => setCount(e.target.value)}
                aria-invalid={Boolean(fields.count) || undefined}
                aria-describedby={`${id}-count-hint`}
                className={inputClasses(Boolean(fields.count))}
              />
            </div>
          </div>
          <p id={`${id}-count-hint`} className={cn("text-xs", fields.count ? "flex items-center gap-1 text-error" : "text-secondary")}>
            {fields.count ? (
              <>
                <Icon name="alert" size={14} />
                {fields.count}
              </>
            ) : (
              t("They follow the last date ({day}), at {clock} {zone}.", { day: formatDay(last, tz, { intl }), clock, zone: zoneAbbreviation(tz, last) })
            )}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {extras.map((extra, i) => {
            const problem = fields[`startsAt.${i}`] ?? (i === 0 ? fields.startsAt : undefined);
            return (
              <div key={extra.key} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <label htmlFor={`${id}-date-${extra.key}`} className="sr-only">
                    {t("New date {number}", { number: i + 1 })}
                  </label>
                  <input
                    id={`${id}-date-${extra.key}`}
                    type="datetime-local"
                    value={extra.value}
                    onChange={(e) => setExtras(extras.map((x) => (x.key === extra.key ? { ...x, value: e.target.value } : x)))}
                    aria-invalid={Boolean(problem) || undefined}
                    className={inputClasses(Boolean(problem))}
                  />
                  {extras.length > 1 && (
                    <button type="button" onClick={() => setExtras(extras.filter((x) => x.key !== extra.key))} aria-label={t("Remove date {number}", { number: i + 1 })} className="rounded-md p-1.5 text-secondary hover:bg-muted hover:text-error">
                      <Icon name="x" size={16} />
                    </button>
                  )}
                </div>
                {problem && (
                  <p className="flex items-center gap-1 text-xs text-error">
                    <Icon name="alert" size={14} />
                    {problem}
                  </p>
                )}
              </div>
            );
          })}
          <div className="flex items-center justify-between gap-3">
            <Button
              variant="secondary"
              size="small"
              disabled={extras.length >= 12}
              onClick={() => {
                const previous = extras.at(-1)?.value;
                const next = previous ? toZonedInput(new Date(new Date(fromZonedInput(previous, tz) ?? last).getTime() + 7 * 86_400_000).toISOString(), tz) : "";
                setExtras([...extras, { key: Math.max(...extras.map((x) => x.key)) + 1, value: next }]);
              }}
            >
              <Icon name="plus" size={16} />
              Add another
            </Button>
            <span className="text-xs text-secondary">{t("Times are in {zoneCity} time.", { zoneCity: zoneCity(tz) })}</span>
          </div>
        </div>
      )}
      <div aria-live="polite">{error ? <ErrorNotice error={error} /> : null}</div>
    </Dialog>
  );
}

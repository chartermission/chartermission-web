"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminPeriodRow } from "@chartermission/contracts";
import { Button, Chip, Icon, SegmentedControl, cn } from "@chartermission/ui";
import { FormModal } from "@/components/ambassadors/modal";
import { FormNotice, TextField } from "@/components/form-field";
import { EmptyState } from "@/components/states";
import { DateTime } from "@/components/time";
import { toast } from "@/components/toast";
import { useIntlTag, useT } from "@/i18n/client";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import { PERIOD_KEY_PATTERN, PERIOD_STATUS_CHIP, periodLabel, previousPeriodKey } from "@/lib/competition";
import { SelectField } from "./config-fields";

type Kind = AdminPeriodRow["kind"];

/** GET /admin/competition/periods?kind=: weeks or months, newest first, each opening its review. */
export function PeriodsList({ kind, periods }: { kind: Kind; periods: AdminPeriodRow[] }) {
  const t = useT();
  const tag = useIntlTag();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [locking, setLocking] = useState(false);
  const numbers = new Intl.NumberFormat(tag);
  const waiting = periods.filter((p) => p.status === "in_review");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<Kind>
          label={t("Periods")}
          value={kind}
          onChange={(k) => startNavigation(() => router.push(k === "month" ? "/competition/review" : "/competition/review?kind=week", { scroll: false }))}
          items={[
            { value: "month", label: t("Months") },
            { value: "week", label: t("Weeks") },
          ]}
        />
        <Button variant="secondary" size="small" onClick={() => setLocking(true)}>
          <Icon name="clock" size={16} />
          Lock a period
        </Button>
      </div>

      {waiting.length > 0 && (
        <FormNotice tone="warning">
          {t("{count} periods are waiting for review. Clear or action their flags, then publish the results.", { count: waiting.length })}
        </FormNotice>
      )}

      <div className={cn("overflow-x-auto rounded-card border border-line bg-card transition-opacity", navigating && "opacity-80")}>
        {periods.length === 0 ? (
          <EmptyState icon="calendar" title={kind === "month" ? t("No months yet") : t("No weeks yet")}>
            {t("Periods appear here once the competition has run for one. You can lock one yourself to test the review.")}
          </EmptyState>
        ) : (
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <caption className="sr-only">{kind === "month" ? t("Months, newest first") : t("Weeks, newest first")}</caption>
            <thead className="bg-muted text-label text-secondary uppercase">
              <tr>
                <th scope="col" className="py-2.5 ps-4 pe-2 text-start font-semibold">
                  Period
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  Status
                </th>
                <th scope="col" className="px-2 py-2.5 text-end font-semibold">
                  Taking part
                </th>
                <th scope="col" className="px-2 py-2.5 text-end font-semibold">
                  Open flags
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  Review until
                </th>
                <th scope="col" className="py-2.5 ps-2 pe-4 text-start font-semibold">
                  Published
                </th>
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => {
                const chip = PERIOD_STATUS_CHIP[p.status];
                return (
                  <tr key={p.id} className="h-14 border-t border-line hover:bg-surface">
                    <td className="py-2 ps-4 pe-2">
                      <Link href={`/competition/review/${p.id}`} className="flex flex-col font-medium text-primary hover:underline">
                        {periodLabel(p.periodKey, tag, t)}
                        <span className="text-xs font-normal text-secondary">
                          <DateTime iso={p.startsAt} dateOnly /> – <DateTime iso={p.endsAt} dateOnly />
                        </span>
                      </Link>
                    </td>
                    <td className="px-2 py-2">
                      <Chip tone={chip.tone} className="px-2! py-0.5! text-xs!">
                        {t(chip.label)}
                      </Chip>
                    </td>
                    <td className="px-2 py-2 text-end text-body tabular-nums">{numbers.format(p.participants)}</td>
                    <td className={cn("px-2 py-2 text-end tabular-nums", p.openFlags ? "font-semibold text-warning" : "text-secondary")}>{numbers.format(p.openFlags)}</td>
                    <td className="px-2 py-2 text-body">{p.reviewUntil ? <DateTime iso={p.reviewUntil} /> : <span className="text-secondary">—</span>}</td>
                    <td className="py-2 ps-2 pe-4 text-body">{p.publishedAt ? <DateTime iso={p.publishedAt} /> : <span className="text-secondary">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {locking && (
        <LockPeriodDialog
          initialKind={kind}
          onClose={() => setLocking(false)}
          onLocked={(row) => {
            setLocking(false);
            toast(t("{period} locked. Its results are ready for review.", { period: periodLabel(row?.periodKey ?? "", tag, t) }));
            if (row?.id) router.push(`/competition/review/${row.id}`);
            else router.refresh();
          }}
        />
      )}
    </div>
  );
}

/** POST /admin/competition/periods/lock: take the results snapshot of a week or month now (for testing, or if the job missed it). */
function LockPeriodDialog({ initialKind, onClose, onLocked }: { initialKind: Kind; onClose: () => void; onLocked: (row: AdminPeriodRow | undefined) => void }) {
  const t = useT();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [key, setKey] = useState(() => previousPeriodKey(initialKind));
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  return (
    <FormModal
      title={t("Lock a period")}
      description={t("Locking takes the period’s final results, records the tiers and starts the review window. Use it to test the review, or if the automatic lock didn’t run.")}
      submitLabel={t("Lock period")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        const periodKey = key.trim();
        if (!PERIOD_KEY_PATTERN[kind].test(periodKey)) {
          setFieldError(kind === "month" ? t("Use the form 2027-03") : t("Use the form 2027-W03"));
          return;
        }
        setBusy(true);
        setError(null);
        try {
          onLocked(await api<AdminPeriodRow | undefined>("/admin/competition/periods/lock", { method: "POST", body: { kind, periodKey } }));
        } catch (e) {
          if (e instanceof ApiError && e.fields?.periodKey) setFieldError(e.fields.periodKey);
          setError(errorMessage(e));
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label={t("Kind")}
          value={kind}
          options={[
            { value: "month", label: "Month" },
            { value: "week", label: "Week" },
          ]}
          onChange={(next: Kind) => {
            setKind(next);
            if (!touched) setKey(previousPeriodKey(next));
            setFieldError(null);
          }}
        />
        <TextField
          label={t("Period")}
          name="periodKey"
          value={key}
          maxLength={8}
          onChange={(e) => {
            setKey(e.target.value);
            setTouched(true);
            setFieldError(null);
          }}
          hint={kind === "month" ? t("Year and month, e.g. 2027-03") : t("Year and ISO week, e.g. 2027-W03")}
          error={fieldError}
        />
      </div>
    </FormModal>
  );
}

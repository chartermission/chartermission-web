"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { StatusAwardKind, type AdminStatusRow, type GrantStatusInput } from "@chartermission/contracts";
import { Button, Chip, FilterSelect, Icon, SegmentedControl, cn } from "@chartermission/ui";
import { ChapterPicker } from "@/components/chapter-picker";
import { FormModal } from "@/components/ambassadors/modal";
import { TextField } from "@/components/form-field";
import { ReasonDialog } from "@/components/reason-dialog";
import { RowMenu } from "@/components/row-menu";
import { EmptyState } from "@/components/states";
import { DateTime } from "@/components/time";
import { toast } from "@/components/toast";
import { NoTranslate } from "@/i18n/auto";
import { useIntlTag, useT } from "@/i18n/client";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import { CHAPTER_STATUS_KINDS, STATUS_KIND_LABELS, periodLabel } from "@/lib/competition";
import { SelectField } from "./config-fields";
import { MemberCell } from "./member-cell";
import { MemberPicker, type PickedMember } from "./member-picker";

export type StatusFilters = { kind?: StatusAwardKind; active: "active" | "ended" | "all" };

function search(filters: StatusFilters): string {
  const qs = new URLSearchParams();
  if (filters.kind) qs.set("kind", filters.kind);
  if (filters.active !== "active") qs.set("active", filters.active === "ended" ? "false" : "all");
  const s = qs.toString();
  return s ? `?${s}` : "";
}

const KIND_OPTIONS = StatusAwardKind.options.map((k) => ({ value: k, label: STATUS_KIND_LABELS[k] }));

/** GET /admin/competition/statuses: filter, grant (POST statuses) and revoke (POST statuses/{id}/revoke). */
export function StatusesConsole({ filters, initial }: { filters: StatusFilters; initial: AdminStatusRow[] }) {
  const t = useT();
  const tag = useIntlTag();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [rows, setRows] = useState(initial);
  const [granting, setGranting] = useState(false);
  const [revoking, setRevoking] = useState<AdminStatusRow | null>(null);

  const navigate = (next: StatusFilters) => startNavigation(() => router.push(`/competition/statuses${search(next)}`, { scroll: false }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label={t("Filter statuses")} aria-busy={navigating} className="flex flex-wrap items-center gap-2">
          <SegmentedControl<StatusFilters["active"]>
            label={t("Show")}
            size="small"
            value={filters.active}
            onChange={(active) => navigate({ ...filters, active })}
            items={[
              { value: "active", label: t("Current") },
              { value: "ended", label: t("Ended or revoked") },
              { value: "all", label: t("All") },
            ]}
          />
          <FilterSelect
            label={t("Kind")}
            options={[{ value: "", label: t("All kinds") }, ...KIND_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))]}
            value={filters.kind ?? ""}
            onChange={(e) => navigate({ ...filters, kind: (e.target.value || undefined) as StatusAwardKind | undefined })}
          />
        </div>
        <Button size="small" onClick={() => setGranting(true)}>
          <Icon name="plus" size={16} />
          Grant a status
        </Button>
      </div>

      <div className={cn("overflow-x-auto rounded-card border border-line bg-card transition-opacity", navigating && "opacity-80")}>
        {rows.length === 0 ? (
          <EmptyState icon="verified" title="No statuses match">
            Statuses are awarded when monthly results are published, or granted here by hand.
          </EmptyState>
        ) : (
          <table className="w-full min-w-[860px] border-collapse text-sm">
            <caption className="sr-only">Statuses</caption>
            <thead className="bg-muted text-label text-secondary uppercase">
              <tr>
                <th scope="col" className="py-2.5 ps-4 pe-2 text-start font-semibold">
                  Member
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  Status
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  For
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  From
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  Until
                </th>
                <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                  State
                </th>
                <th scope="col" className="w-[52px] py-2.5 ps-2 pe-4">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="h-14 border-t border-line align-middle">
                  <td className="py-2 ps-4 pe-2">
                    <MemberCell member={row.member} />
                  </td>
                  <td className="px-2 py-2">
                    <span className="flex flex-col">
                      <span className="font-medium text-ink">
                        <NoTranslate>{row.label}</NoTranslate>
                      </span>
                      <span className="text-xs text-secondary">{t(STATUS_KIND_LABELS[row.kind])}</span>
                    </span>
                  </td>
                  <td className="px-2 py-2 text-body">
                    <span className="flex flex-col">
                      {row.periodKey && <span>{periodLabel(row.periodKey, tag, t)}</span>}
                      {row.chapter && (
                        <span className="text-xs text-secondary" dir="auto">
                          {row.chapter.name}
                        </span>
                      )}
                      {!row.periodKey && !row.chapter && <span className="text-secondary">—</span>}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-body">
                    <DateTime iso={row.startsAt} dateOnly />
                  </td>
                  <td className="px-2 py-2 text-body">{row.endsAt ? <DateTime iso={row.endsAt} dateOnly /> : t("Permanent")}</td>
                  <td className="px-2 py-2">
                    {row.revokedAt ? (
                      <span className="flex flex-col items-start gap-0.5">
                        <Chip tone="error" className="px-2! py-0.5! text-xs!">
                          Revoked
                        </Chip>
                        {row.revokeReason && (
                          <span className="max-w-[200px] truncate text-xs text-secondary" title={row.revokeReason}>
                            <NoTranslate>{row.revokeReason}</NoTranslate>
                          </span>
                        )}
                      </span>
                    ) : row.active ? (
                      <Chip tone="success" className="px-2! py-0.5! text-xs!">
                        Active
                      </Chip>
                    ) : (
                      <Chip tone="neutral" className="px-2! py-0.5! text-xs!">
                        Ended
                      </Chip>
                    )}
                  </td>
                  <td className="py-2 ps-2 pe-4 text-end">
                    <RowMenu
                      label={t("Actions for {name}", { name: row.label })}
                      items={[{ label: t("Revoke…"), danger: true, hidden: !!row.revokedAt, onSelect: () => setRevoking(row) }]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {granting && (
        <GrantStatusDialog
          onClose={() => setGranting(false)}
          onGranted={(row) => {
            setGranting(false);
            if (row) setRows((list) => [row, ...list]);
            else router.refresh();
            toast(t("Status granted."));
          }}
        />
      )}
      {revoking && (
        <ReasonDialog
          title={t("Revoke “{label}”?", { label: revoking.label })}
          description={t("It comes off {name}’s profile at once. The reason is kept in the audit log.", { name: revoking.member.name })}
          confirmLabel={t("Revoke status")}
          tone="danger"
          minReasonLength={3}
          onClose={() => setRevoking(null)}
          onConfirm={async (reason) => {
            const updated = await api<AdminStatusRow | undefined>(`/admin/competition/statuses/${revoking.id}/revoke`, { method: "POST", body: { reason } });
            const next = updated ?? { ...revoking, active: false, revokedAt: new Date().toISOString(), revokeReason: reason };
            setRows((list) => (filters.active === "active" ? list.filter((r) => r.id !== revoking.id) : list.map((r) => (r.id === revoking.id ? next : r))));
            toast(t("Status revoked."));
            setRevoking(null);
          }}
        />
      )}
    </div>
  );
}

/** POST /admin/competition/statuses. */
function GrantStatusDialog({ onClose, onGranted }: { onClose: () => void; onGranted: (row: AdminStatusRow | undefined) => void }) {
  const t = useT();
  const [member, setMember] = useState<PickedMember | null>(null);
  const [kind, setKind] = useState<StatusAwardKind>("top_voice");
  const [label, setLabel] = useState(STATUS_KIND_LABELS.top_voice);
  const [labelTouched, setLabelTouched] = useState(false);
  const [periodKey, setPeriodKey] = useState("");
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [endsOn, setEndsOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const chapterKind = CHAPTER_STATUS_KINDS.includes(kind);

  return (
    <FormModal
      wide
      title={t("Grant a status")}
      description={t("For corrections and special cases. Monthly statuses are awarded automatically when results are published.")}
      submitLabel={t("Grant status")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        const problems: Record<string, string> = {};
        if (!member) problems.userId = t("Choose a member");
        if (!label.trim()) problems.label = t("This field is required");
        if (periodKey.trim() && !/^\d{4}-(W\d{2}|\d{2})$/.test(periodKey.trim())) problems.periodKey = t("Use the form 2027-03");
        if (chapterKind && !chapterId) problems.chapterId = t("Choose a chapter");
        setFields(problems);
        if (Object.keys(problems).length || !member) return;
        const body: GrantStatusInput = {
          userId: member.id,
          kind,
          label: label.trim(),
          ...(periodKey.trim() ? { periodKey: periodKey.trim() } : {}),
          ...(chapterKind && chapterId ? { chapterId } : {}),
          // The status ends at the end of the chosen day (UTC).
          ...(endsOn ? { endsAt: new Date(`${endsOn}T23:59:59.000Z`).toISOString() } : {}),
        };
        setBusy(true);
        setError(null);
        try {
          onGranted(await api<AdminStatusRow | undefined>("/admin/competition/statuses", { method: "POST", body }));
        } catch (e) {
          if (e instanceof ApiError && e.fields) setFields(e.fields);
          setError(errorMessage(e));
          setBusy(false);
        }
      }}
    >
      <MemberPicker label={t("Member")} value={member} onChange={setMember} error={fields.userId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label={t("Kind")}
          value={kind}
          options={KIND_OPTIONS}
          onChange={(k) => {
            setKind(k);
            if (!labelTouched) setLabel(STATUS_KIND_LABELS[k]);
          }}
          error={fields.kind}
        />
        <TextField
          label={t("Label")}
          value={label}
          maxLength={60}
          onChange={(e) => {
            setLabel(e.target.value);
            setLabelTouched(true);
          }}
          hint={t("What the profile shows, e.g. “Top Voice”.")}
          error={fields.label}
        />
        <TextField
          label={t("Month or week (optional)")}
          value={periodKey}
          maxLength={10}
          placeholder="2027-03"
          onChange={(e) => setPeriodKey(e.target.value)}
          hint={t("Shown with the status, e.g. “Top Voice · March 2027”.")}
          error={fields.periodKey}
        />
        <TextField
          label={t("Ends on (optional)")}
          type="date"
          value={endsOn}
          onChange={(e) => setEndsOn(e.target.value)}
          hint={t("Leave empty for a permanent status.")}
          error={fields.endsAt}
        />
      </div>
      {chapterKind && <ChapterPicker label={t("Chapter")} value={chapterId} onChange={setChapterId} clearable error={fields.chapterId} />}
    </FormModal>
  );
}

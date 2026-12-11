"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AdminPointsAppealRow } from "@chartermission/contracts";
import { Button, Chip, SegmentedControl, cn } from "@chartermission/ui";
import { ReasonDialog } from "@/components/reason-dialog";
import { EmptyState } from "@/components/states";
import { DateTime } from "@/components/time";
import { toast } from "@/components/toast";
import { NoTranslate } from "@/i18n/auto";
import { useIntlTag, useT } from "@/i18n/client";
import { api } from "@/lib/api/client";
import { ACTION_LABELS, APPEAL_STATUS_CHIP, POINTS_BOARD_LABELS, entryHref, signedPoints } from "@/lib/competition";
import { MemberCell } from "./member-cell";

export type AppealFilter = "pending" | "upheld" | "overturned" | "all";

/**
 * GET /admin/competition/appeals?status=. Each appeal shows the reversed entry, why it was
 * reversed and what the member says; deciding (POST appeals/{id}/decide) tells the member.
 */
export function AppealsQueue({ filter, initial }: { filter: AppealFilter; initial: AdminPointsAppealRow[] }) {
  const t = useT();
  const tag = useIntlTag();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [appeals, setAppeals] = useState(initial);
  const [deciding, setDeciding] = useState<{ appeal: AdminPointsAppealRow; status: "upheld" | "overturned" } | null>(null);
  const numbers = new Intl.NumberFormat(tag);

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl<AppealFilter>
        label={t("Show appeals")}
        className="self-start"
        value={filter}
        onChange={(next) => startNavigation(() => router.push(next === "pending" ? "/competition/appeals" : `/competition/appeals?status=${next}`, { scroll: false }))}
        items={[
          { value: "pending", label: t("Waiting") },
          { value: "upheld", label: t("Upheld") },
          { value: "overturned", label: t("Restored") },
          { value: "all", label: t("All") },
        ]}
      />
      <div className={cn("rounded-card border border-line bg-card transition-opacity", navigating && "opacity-80")}>
        {appeals.length === 0 ? (
          <EmptyState icon="flag" title={filter === "pending" ? t("No appeals waiting") : t("No appeals here")}>
            {filter === "pending" ? t("When a member appeals a reversal of their points, it shows here.") : null}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {appeals.map((appeal) => {
              const chip = APPEAL_STATUS_CHIP[appeal.status];
              const entry = appeal.entry;
              return (
                <li key={appeal.id} className="flex flex-col gap-3 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <MemberCell member={appeal.member} size={40} />
                    <div className="flex items-center gap-2">
                      <Chip tone={chip.tone} className="px-2! py-0.5! text-xs!">
                        {t(chip.label)}
                      </Chip>
                      <span className="text-xs text-secondary">
                        {t("Appealed")} <DateTime iso={appeal.createdAt} />
                      </span>
                    </div>
                  </div>
                  <dl className="grid gap-3 rounded-lg bg-surface p-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-xs text-secondary">Reversed entry</dt>
                      <dd className="text-ink">
                        <span className="font-semibold tabular-nums">{signedPoints(entry.points, numbers)}</span> · {t(ACTION_LABELS[entry.action])} ·{" "}
                        {t(POINTS_BOARD_LABELS[entry.board])}
                      </dd>
                      <dd className="text-xs text-secondary">
                        {entry.href ? (
                          <a href={entryHref(entry.href)} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                            {entry.reason}
                          </a>
                        ) : (
                          entry.reason
                        )}{" "}
                        · {entry.day}
                      </dd>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-xs text-secondary">Why it was reversed</dt>
                      <dd className="text-ink">{entry.reversalReason ?? t("No reason recorded")}</dd>
                    </div>
                  </dl>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs text-secondary">The member says</span>
                    <p className="text-sm whitespace-pre-line text-body" dir="auto">
                      <NoTranslate>{appeal.statement}</NoTranslate>
                    </p>
                  </div>
                  {appeal.status !== "pending" ? (
                    <p className="text-xs text-secondary">
                      {t("Decided")} {appeal.decidedAt && <DateTime iso={appeal.decidedAt} />}
                      {appeal.note && (
                        <>
                          {" · "}
                          <NoTranslate>{appeal.note}</NoTranslate>
                        </>
                      )}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <Button size="small" onClick={() => setDeciding({ appeal, status: "overturned" })}>
                        Restore the points
                      </Button>
                      <Button variant="secondary" size="small" onClick={() => setDeciding({ appeal, status: "upheld" })}>
                        Uphold the reversal
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {deciding && (
        <ReasonDialog
          title={deciding.status === "overturned" ? t("Restore {name}’s points?", { name: deciding.appeal.member.name }) : t("Uphold the reversal?")}
          description={
            deciding.status === "overturned"
              ? t("The reversed points are given back and the boards recalculated. The member is told.")
              : t("The points stay reversed. This was the member’s only appeal for this entry; they are told your decision.")
          }
          confirmLabel={deciding.status === "overturned" ? t("Restore points") : t("Uphold reversal")}
          reasonField="optional"
          reasonLabel={t("Note to the member")}
          reasonPlaceholder={t("Explain the decision")}
          reasonHint={t("The member sees this note. It is also kept in the audit log.")}
          minReasonLength={3}
          maxReasonLength={1000}
          onClose={() => setDeciding(null)}
          onConfirm={async (note) => {
            const { appeal, status } = deciding;
            const updated = await api<AdminPointsAppealRow | undefined>(`/admin/competition/appeals/${appeal.id}/decide`, {
              method: "POST",
              body: { status, ...(note ? { note } : {}) },
            });
            const next: AdminPointsAppealRow = updated ?? { ...appeal, status, note: note || null, decidedAt: new Date().toISOString() };
            setAppeals((list) => (filter === "pending" ? list.filter((a) => a.id !== appeal.id) : list.map((a) => (a.id === appeal.id ? next : a))));
            toast(status === "overturned" ? t("Points restored for {name}.", { name: appeal.member.name }) : t("Reversal upheld for {name}.", { name: appeal.member.name }));
            setDeciding(null);
          }}
        />
      )}
    </div>
  );
}

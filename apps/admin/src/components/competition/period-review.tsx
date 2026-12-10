"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { PointsAction, type AdminPeriodDetail, type FairPlayFlagView, type LeaderboardBoard } from "@chartermission/contracts";
import { Button, Chip, Icon, SegmentedControl, cn } from "@chartermission/ui";
import { Field, FormModal } from "@/components/ambassadors/modal";
import { FormNotice, inputClasses } from "@/components/form-field";
import { ReasonDialog } from "@/components/reason-dialog";
import { EmptyState } from "@/components/states";
import { DateTime, useNow } from "@/components/time";
import { toast } from "@/components/toast";
import { NoTranslate } from "@/i18n/auto";
import { useIntlTag, useT } from "@/i18n/client";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import { ACTION_LABELS, BOARD_LABELS, FLAG_KIND_LABELS, FLAG_STATUS_CHIP, PERIOD_KIND_LABELS, PERIOD_STATUS_CHIP, periodLabel } from "@/lib/competition";
import { LeaderboardTable } from "./leaderboard-browser";
import { MemberCell } from "./member-cell";
import { MemberPicker, type PickedMember } from "./member-picker";

/** Actions a flag decision can reverse (everything that earns points). */
const REVERSIBLE = PointsAction.options.filter((a) => a !== "manual_adjustment");

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-secondary">{label}</dt>
      <dd className="text-sm text-ink">{children}</dd>
    </div>
  );
}

/**
 * One period's review (GET /admin/competition/periods/{id}): results per board, Top Voices,
 * Chapter Cup and fair-play flags. Publishing waits for every flag to be cleared or actioned,
 * unless the admin confirms "publish anyway".
 */
export function PeriodReview({ initial }: { initial: AdminPeriodDetail }) {
  const t = useT();
  const tag = useIntlTag();
  const now = useNow();
  const numbers = new Intl.NumberFormat(tag);
  const [period, setPeriod] = useState(initial);
  const [board, setBoard] = useState<LeaderboardBoard>(initial.boards[0]?.board ?? "overall");
  const [dialog, setDialog] = useState<{ kind: "clear" | "action"; flag: FairPlayFlagView } | "flag" | "publish" | "force" | null>(null);

  const openFlags = period.flags.filter((f) => f.status === "open");
  const label = periodLabel(period.periodKey, tag, t);
  const rows = period.boards.find((b) => b.board === board)?.rows ?? [];
  const reviewRunning = period.reviewUntil && now !== null && new Date(period.reviewUntil).getTime() > now;
  const statusChip = PERIOD_STATUS_CHIP[period.status];

  async function reload() {
    try {
      setPeriod(await api<AdminPeriodDetail>(`/admin/competition/periods/${period.id}`));
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  async function publish(force: boolean) {
    await api(`/admin/competition/periods/${period.id}/publish`, { method: "POST", body: force ? { force: true } : {} });
    setDialog(null);
    toast(t("{period} published. Members can see the results and statuses.", { period: label }));
    await reload();
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Link href={period.kind === "week" ? "/competition/review?kind=week" : "/competition/review"} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
            <Icon name="chevron-left" size={14} className="rtl:rotate-180" />
            {period.kind === "week" ? t("All weeks") : t("All months")}
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-h1 text-ink">
            {label}
            <Chip tone={statusChip.tone}>{t(statusChip.label)}</Chip>
          </h1>
          <p className="text-sm text-secondary">
            {t(PERIOD_KIND_LABELS[period.kind])} · <DateTime iso={period.startsAt} dateOnly /> – <DateTime iso={period.endsAt} dateOnly />
          </p>
        </div>
        {period.status === "in_review" && (
          <div className="flex flex-wrap items-center gap-2">
            {openFlags.length > 0 && (
              <Button variant="ghost" size="small" onClick={() => setDialog("force")}>
                Publish anyway…
              </Button>
            )}
            <Button size="small" disabled={openFlags.length > 0} onClick={() => setDialog("publish")} title={openFlags.length ? t("Clear or action every flag first") : undefined}>
              <Icon name="megaphone" size={16} />
              Publish results
            </Button>
          </div>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-4 rounded-card border border-line bg-card p-4 sm:grid-cols-3 lg:grid-cols-5">
        <Fact label={t("Taking part")}>{numbers.format(period.participants)}</Fact>
        <Fact label={t("Locked")}>{period.lockedAt ? <DateTime iso={period.lockedAt} /> : t("Not yet")}</Fact>
        <Fact label={t("Review until")}>{period.reviewUntil ? <DateTime iso={period.reviewUntil} /> : "—"}</Fact>
        <Fact label={t("Published")}>{period.publishedAt ? <DateTime iso={period.publishedAt} /> : t("Not yet")}</Fact>
        <Fact label={t("Open flags")}>
          <span className={cn("tabular-nums", openFlags.length > 0 && "font-semibold text-warning")}>{numbers.format(openFlags.length)}</span>
        </Fact>
      </dl>

      {period.status === "open" && <FormNotice tone="info">This period hasn’t locked yet: the results below are live and will change.</FormNotice>}
      {period.status === "in_review" && openFlags.length > 0 && (
        <FormNotice tone="warning">{t("{count} flags are open. Clear or action each one before publishing.", { count: openFlags.length })}</FormNotice>
      )}
      {period.status === "in_review" && reviewRunning && period.reviewUntil && (
        <FormNotice tone="info">
          {t("The review window runs until")} <DateTime iso={period.reviewUntil} />. {t("Results publish automatically after it only when auto-publish is on and no flags are open.")}
        </FormNotice>
      )}
      {period.status === "published" && <FormNotice tone="success">These results are published: statuses and badges have been awarded.</FormNotice>}

      <section aria-labelledby="flags-title" className="flex flex-col rounded-card border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 id="flags-title" className="text-h3 text-ink">
            {t("Fair-play flags · {count}", { count: period.flags.length })}
          </h2>
          {period.status !== "published" && (
            <Button variant="secondary" size="small" onClick={() => setDialog("flag")}>
              <Icon name="flag" size={16} />
              Add a flag
            </Button>
          )}
        </div>
        {period.flags.length === 0 ? (
          <EmptyState icon="shield" title="No flags">
            Spikes and unverified winners are flagged automatically when the period locks.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {period.flags.map((flag) => {
              const chip = FLAG_STATUS_CHIP[flag.status];
              return (
                <li key={flag.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="flex min-w-[260px] flex-1 flex-col gap-1.5">
                    <MemberCell member={flag.member} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Chip tone="neutral" className="px-2! py-0.5! text-xs!">
                        {t(FLAG_KIND_LABELS[flag.kind])}
                      </Chip>
                      <Chip tone={chip.tone} className="px-2! py-0.5! text-xs!">
                        {t(chip.label)}
                      </Chip>
                    </div>
                    <p className="text-sm text-body">{flag.detail}</p>
                    {flag.note && (
                      <p className="text-xs text-secondary">
                        {t("Note:")} <NoTranslate>{flag.note}</NoTranslate>
                      </p>
                    )}
                    {flag.decidedAt && (
                      <p className="text-xs text-secondary">
                        {t("Decided")} <DateTime iso={flag.decidedAt} />
                      </p>
                    )}
                  </div>
                  {flag.status === "open" && (
                    <div className="flex gap-2">
                      <Button variant="secondary" size="small" onClick={() => setDialog({ kind: "clear", flag })}>
                        Clear
                      </Button>
                      <Button variant="ghost" size="small" className="text-error hover:bg-error-light" onClick={() => setDialog({ kind: "action", flag })}>
                        Reverse points…
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="results-title" className="flex flex-col rounded-card border border-line bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 id="results-title" className="text-h3 text-ink">
            Results · Africa
          </h2>
          {period.boards.length > 0 && (
            <SegmentedControl<LeaderboardBoard>
              label={t("Board")}
              size="small"
              value={board}
              onChange={setBoard}
              items={period.boards.map((b) => ({ value: b.board, label: t(BOARD_LABELS[b.board]) }))}
            />
          )}
        </div>
        {rows.length === 0 ? (
          <EmptyState icon="chart" title="Nobody ranked on this board" />
        ) : (
          <LeaderboardTable rows={rows} caption={t("{board} results for {period}", { board: t(BOARD_LABELS[board]), period: label })} />
        )}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-2">
        <section aria-labelledby="voices-title" className="flex flex-col rounded-card border border-line bg-card">
          <div className="border-b border-line px-4 py-3">
            <h2 id="voices-title" className="text-h3 text-ink">
              Top Voices
            </h2>
          </div>
          <div className="flex flex-col gap-1 border-b border-line px-4 py-3">
            <span className="text-label text-secondary uppercase">Top Voice</span>
            {period.topVoice ? <MemberCell member={period.topVoice} size={40} /> : <span className="text-sm text-secondary">No Top Voice this period.</span>}
          </div>
          {period.chapterTopVoices.length === 0 ? (
            <p className="px-4 py-4 text-sm text-secondary">No Chapter Top Voices.</p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Chapter Top Voices</caption>
              <thead className="bg-muted text-label text-secondary uppercase">
                <tr>
                  <th scope="col" className="py-2 ps-4 pe-2 text-start font-semibold">
                    Chapter
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-semibold">
                    Chapter Top Voice
                  </th>
                  <th scope="col" className="py-2 ps-2 pe-4 text-end font-semibold">
                    Points
                  </th>
                </tr>
              </thead>
              <tbody>
                {period.chapterTopVoices.map((row) => (
                  <tr key={row.chapter.id} className="border-t border-line">
                    <td className="py-2 ps-4 pe-2 text-body" dir="auto">
                      {row.chapter.name}
                    </td>
                    <td className="px-2 py-2">
                      <MemberCell member={row.member} size={24} handle={false} />
                    </td>
                    <td className="py-2 ps-2 pe-4 text-end font-semibold text-ink tabular-nums">{numbers.format(row.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section aria-labelledby="cup-title" className="flex flex-col rounded-card border border-line bg-card">
          <div className="border-b border-line px-4 py-3">
            <h2 id="cup-title" className="text-h3 text-ink">
              Chapter Cup
            </h2>
          </div>
          {period.chapterCup.length === 0 ? (
            <p className="px-4 py-4 text-sm text-secondary">No chapter had enough active members to rank.</p>
          ) : (
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">Chapter Cup: chapters by average points per active member</caption>
              <thead className="bg-muted text-label text-secondary uppercase">
                <tr>
                  <th scope="col" className="py-2 ps-4 pe-2 text-end font-semibold">
                    #
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-semibold">
                    Chapter
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-semibold">
                    Active members
                  </th>
                  <th scope="col" className="py-2 ps-2 pe-4 text-end font-semibold">
                    Average points
                  </th>
                </tr>
              </thead>
              <tbody>
                {period.chapterCup.map((row) => (
                  <tr key={row.chapter.id} className="border-t border-line">
                    <td className="py-2 ps-4 pe-2 text-end font-semibold text-secondary tabular-nums">{row.rank}</td>
                    <td className="px-2 py-2 text-body" dir="auto">
                      {row.chapter.name}
                    </td>
                    <td className="px-2 py-2 text-end text-body tabular-nums">{numbers.format(row.activeMembers)}</td>
                    <td className="py-2 ps-2 pe-4 text-end font-semibold text-ink tabular-nums">
                      {new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(row.avgPoints)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {dialog === "publish" && (
        <ReasonDialog
          title={t("Publish the results for {period}?", { period: label })}
          description={t("Members see the winners, and tier badges, Top Voice, the gold frame and other statuses are awarded. This can’t be undone.")}
          confirmLabel={t("Publish results")}
          reasonField="none"
          onClose={() => setDialog(null)}
          onConfirm={() => publish(false)}
        />
      )}
      {dialog === "force" && (
        <ReasonDialog
          title={t("Publish with open flags?")}
          description={
            <span className="flex flex-col gap-2">
              <span>{t("{count} flags are still open. Members they concern keep their rank and statuses as they are now.", { count: openFlags.length })}</span>
              <span>{t("Only do this when you’re sure the flags don’t change the winners.")}</span>
            </span>
          }
          confirmLabel={t("Publish anyway")}
          tone="danger"
          reasonField="none"
          onClose={() => setDialog(null)}
          onConfirm={() => publish(true)}
        />
      )}
      {dialog && typeof dialog === "object" && (
        <ReasonDialog
          title={dialog.kind === "clear" ? t("Clear this flag?") : t("Reverse this member’s points?")}
          description={
            dialog.kind === "clear"
              ? t("The member keeps their points and rank for {period}.", { period: label })
              : t("Points the member earned in {period} are reversed and the results recalculated. They are told why and can appeal once.", { period: label })
          }
          confirmLabel={dialog.kind === "clear" ? t("Clear flag") : t("Reverse points")}
          tone={dialog.kind === "clear" ? "primary" : "danger"}
          reasonField={dialog.kind === "clear" ? "optional" : "required"}
          reasonLabel={t("Note")}
          reasonPlaceholder={dialog.kind === "clear" ? t("Why the activity is fine") : t("What went wrong. The member sees this reason.")}
          minReasonLength={3}
          maxReasonLength={1000}
          onClose={() => setDialog(null)}
          onConfirm={async (note, data) => {
            const reverseActions = data.getAll("reverseActions").map(String) as PointsAction[];
            await api(`/admin/competition/flags/${dialog.flag.id}/decide`, {
              method: "POST",
              body: {
                status: dialog.kind === "clear" ? "cleared" : "actioned",
                ...(note ? { note } : {}),
                ...(dialog.kind === "action" && reverseActions.length ? { reverseActions } : {}),
              },
            });
            toast(dialog.kind === "clear" ? t("Flag cleared.") : t("Points reversed for {name}.", { name: dialog.flag.member.name }));
            setDialog(null);
            await reload();
          }}
        >
          {dialog.kind === "action" && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-label text-ink">Which points</legend>
              <p className="text-xs text-secondary">Tick the actions to reverse. Leave all unticked to reverse everything the member earned in the period.</p>
              <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
                {REVERSIBLE.map((action) => (
                  <label key={action} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm text-ink hover:bg-muted">
                    <input type="checkbox" name="reverseActions" value={action} className="size-4 accent-primary" />
                    {t(ACTION_LABELS[action])}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </ReasonDialog>
      )}
      {dialog === "flag" && (
        <ManualFlagDialog
          periodId={period.id}
          onClose={() => setDialog(null)}
          onAdded={async () => {
            setDialog(null);
            toast(t("Flag added."));
            await reload();
          }}
        />
      )}
    </div>
  );
}

/** POST /admin/competition/periods/{id}/flags: the team flags a member for review. */
function ManualFlagDialog({ periodId, onClose, onAdded }: { periodId: string; onClose: () => void; onAdded: () => void }) {
  const t = useT();
  const [member, setMember] = useState<PickedMember | null>(null);
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<{ userId?: string; detail?: string }>({});
  return (
    <FormModal
      title={t("Add a fair-play flag")}
      description={t("Flag a member whose activity in this period needs checking. Publishing waits until the flag is cleared or actioned.")}
      submitLabel={t("Add flag")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        const next = { userId: member ? undefined : t("Choose a member"), detail: detail.trim().length < 3 ? t("Say what to check (at least 3 characters)") : undefined };
        setFields(next);
        if (next.userId || next.detail || !member) return;
        setBusy(true);
        setError(null);
        try {
          await api(`/admin/competition/periods/${periodId}/flags`, { method: "POST", body: { userId: member.id, detail: detail.trim() } });
          onAdded();
        } catch (e) {
          if (e instanceof ApiError && e.fields) setFields(e.fields);
          setError(errorMessage(e));
          setBusy(false);
        }
      }}
    >
      <MemberPicker label={t("Member")} value={member} onChange={setMember} error={fields.userId} />
      <Field label={t("What to check")} error={fields.detail}>
        {(id, describedBy) => (
          <textarea
            id={id}
            rows={3}
            maxLength={1000}
            value={detail}
            aria-describedby={describedBy}
            aria-invalid={fields.detail ? true : undefined}
            onChange={(e) => setDetail(e.target.value)}
            placeholder={t("e.g. Many reactions from new accounts on 28 March")}
            className={inputClasses(!!fields.detail, "resize-y")}
          />
        )}
      </Field>
    </FormModal>
  );
}

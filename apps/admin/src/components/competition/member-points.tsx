"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminMemberPoints, PointsAdjustInput, PointsBoard, PointsEntryView } from "@chartermission/contracts";
import { Button, Chip, Icon, cn } from "@chartermission/ui";
import { ChapterPicker } from "@/components/chapter-picker";
import { Field, FormModal } from "@/components/ambassadors/modal";
import { inputClasses } from "@/components/form-field";
import { ReasonDialog } from "@/components/reason-dialog";
import { RowMenu } from "@/components/row-menu";
import { EmptyState, LoadError } from "@/components/states";
import { DateTime } from "@/components/time";
import { toast } from "@/components/toast";
import { NoTranslate } from "@/i18n/auto";
import { useIntlTag, useT } from "@/i18n/client";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import { ACTION_LABELS, APPEAL_STATUS_CHIP, POINTS_BOARD_LABELS, entryHref, memberPointsHref, periodLabel, signedPoints, type Loaded } from "@/lib/competition";
import { NumberField, SelectField } from "./config-fields";
import { MemberCell } from "./member-cell";
import { MemberPicker } from "./member-picker";

const BOARD_OPTIONS = (Object.keys(POINTS_BOARD_LABELS) as PointsBoard[]).map((b) => ({ value: b, label: POINTS_BOARD_LABELS[b] }));

function Stat({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-card border border-line bg-card p-4">
      <dt className="text-sm text-secondary">{label}</dt>
      <dd className="text-h2 text-ink tabular-nums">{children}</dd>
      {sub && <dd className="text-xs text-secondary">{sub}</dd>}
    </div>
  );
}

/**
 * Member points (GET /admin/competition/members/{idOrHandle}): find a member, then adjust points
 * (POST adjust), reverse an entry (POST entries/{id}/reverse) or change their home chapter
 * (PUT members/{userId}/home-chapter). The history pages with ?cursor=.
 */
export function MemberPointsView({ query, result }: { query: string | null; result: Loaded<AdminMemberPoints | null> | null }) {
  const t = useT();
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  return (
    <div className="flex flex-col gap-5">
      <div className="max-w-xl rounded-card border border-line bg-card px-4 py-3" aria-busy={navigating}>
        <MemberPicker
          label={t("Find a member")}
          value={null}
          onChange={(m) => m && startNavigation(() => router.push(memberPointsHref(m.handle)))}
          hint={t("Search by name, @handle or email, or type a @handle and press Enter.")}
        />
      </div>
      {result === null ? (
        <div className="rounded-card border border-line bg-card">
          <EmptyState icon="user" title="Look up a member">
            Their total, level, streak, home chapter, statuses and every points entry show here.
          </EmptyState>
        </div>
      ) : !result.ok ? (
        <LoadError message={result.message} />
      ) : !result.data ? (
        <div className="rounded-card border border-line bg-card">
          <EmptyState icon="search" title={t("No member “{submitted}”", { submitted: query ?? "" })}>
            Check the @handle, or search by name above.
          </EmptyState>
        </div>
      ) : (
        <MemberPointsDetail initial={result.data} />
      )}
    </div>
  );
}

function MemberPointsDetail({ initial }: { initial: AdminMemberPoints }) {
  const t = useT();
  const tag = useIntlTag();
  const numbers = new Intl.NumberFormat(tag);
  const [data, setData] = useState(initial);
  const [history, setHistory] = useState(initial.history.items);
  const [cursor, setCursor] = useState(initial.history.nextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"adjust" | "chapter" | { reverse: PointsEntryView } | null>(null);
  const member = data.member;
  const level = data.level;
  const progress = level.next ? Math.min(100, Math.max(0, Math.round(((data.totalPoints - level.current.minPoints) / Math.max(1, level.next.minPoints - level.current.minPoints)) * 100))) : 100;

  async function reload() {
    try {
      const next = await api<AdminMemberPoints>(`/admin/competition/members/${member.id}`);
      setData(next);
      setHistory(next.history.items);
      setCursor(next.history.nextCursor);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const next = await api<AdminMemberPoints>(`/admin/competition/members/${member.id}`, { query: { cursor } });
      setHistory((list) => [...list, ...next.history.items.filter((e) => !list.some((x) => x.id === e.id))]);
      setCursor(next.history.nextCursor);
    } catch (e) {
      setMoreError(errorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-card px-4 py-3">
        <MemberCell member={member} size={40} />
        <div className="flex flex-wrap gap-2">
          <Button size="small" onClick={() => setDialog("adjust")}>
            <Icon name="plus" size={16} />
            Adjust points
          </Button>
          <Button variant="secondary" size="small" onClick={() => setDialog("chapter")}>
            <Icon name="map-pin" size={16} />
            {data.homeChapter ? t("Change home chapter") : t("Set home chapter")}
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label={t("Total points")}>{numbers.format(data.totalPoints)}</Stat>
        <Stat
          label={t("Level")}
          sub={
            level.next ? (
              <span className="flex flex-col gap-1">
                <span aria-hidden="true" className="block h-1.5 rounded-full bg-primary-tint">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
                </span>
                {t("{points} points to {level}", { points: numbers.format(level.toNext), level: level.next.name })}
              </span>
            ) : (
              t("Top level")
            )
          }
        >
          <span className="text-h3">{level.current.name}</span>
        </Stat>
        <Stat label={t("Streak")} sub={t("Longest: {count} days", { count: data.streak.longest })}>
          {t("{count} days", { count: data.streak.current })}
        </Stat>
        <Stat label={t("Home chapter")}>
          <span className="text-h3" dir="auto">
            {data.homeChapter?.name ?? <span className="text-secondary">{t("Not chosen")}</span>}
          </span>
        </Stat>
      </dl>

      <section aria-labelledby="member-statuses" className="flex flex-col gap-2 rounded-card border border-line bg-card px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="member-statuses" className="text-h3 text-ink">
            Statuses
          </h2>
          <Link href="/competition/statuses" className="text-sm font-medium text-primary hover:underline">
            Manage statuses
          </Link>
        </div>
        {data.statuses.length === 0 ? (
          <p className="text-sm text-secondary">No statuses yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {data.statuses.map((s) => (
              <li key={s.id}>
                <Chip tone={s.active ? "success" : "neutral"} className="text-xs!">
                  <NoTranslate>{s.label}</NoTranslate>
                  {s.periodKey && ` · ${periodLabel(s.periodKey, tag, t)}`}
                  {s.chapter && ` · ${s.chapter.name}`}
                  {!s.active && ` · ${t("ended")}`}
                </Chip>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="member-history" className="flex flex-col rounded-card border border-line bg-card">
        <div className="border-b border-line px-4 py-3">
          <h2 id="member-history" className="text-h3 text-ink">
            Points history
          </h2>
        </div>
        {history.length === 0 ? (
          <EmptyState icon="clock" title="No points yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-sm">
              <caption className="sr-only">Points history, newest first</caption>
              <thead className="bg-muted text-label text-secondary uppercase">
                <tr>
                  <th scope="col" className="py-2.5 ps-4 pe-2 text-start font-semibold">
                    When
                  </th>
                  <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                    What
                  </th>
                  <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                    Board
                  </th>
                  <th scope="col" className="px-2 py-2.5 text-end font-semibold">
                    Points
                  </th>
                  <th scope="col" className="w-[52px] py-2.5 ps-2 pe-4">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {history.map((entry) => (
                  <tr key={entry.id} className={cn("border-t border-line align-top", entry.reversal && "bg-error-light/30")}>
                    <td className="py-2.5 ps-4 pe-2 whitespace-nowrap text-body">
                      <DateTime iso={entry.createdAt} />
                    </td>
                    <td className="px-2 py-2.5">
                      <span className="flex flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-1.5 text-ink">
                          {t(ACTION_LABELS[entry.action])}
                          {entry.reversal && (
                            <Chip tone="error" className="px-2! py-0! text-xs!">
                              Reversal
                            </Chip>
                          )}
                          {entry.appeal && (
                            <Chip tone={APPEAL_STATUS_CHIP[entry.appeal.status].tone} className="px-2! py-0! text-xs!">
                              {t("Appeal: {status}", { status: t(APPEAL_STATUS_CHIP[entry.appeal.status].label) })}
                            </Chip>
                          )}
                        </span>
                        <span className="text-xs text-secondary">
                          {entry.href ? (
                            <a href={entryHref(entry.href)} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                              {entry.reason}
                            </a>
                          ) : (
                            entry.reason
                          )}
                        </span>
                        {entry.reversalReason && <span className="text-xs text-secondary">{t("Reason: {reason}", { reason: entry.reversalReason })}</span>}
                        {entry.requested > entry.points && !entry.reversal && (
                          <span className="text-xs text-secondary">{t("{count} points cut by the daily cap", { count: entry.requested - entry.points })}</span>
                        )}
                      </span>
                    </td>
                    <td className="px-2 py-2.5 text-body">{t(POINTS_BOARD_LABELS[entry.board])}</td>
                    <td className={cn("px-2 py-2.5 text-end font-semibold tabular-nums", entry.points < 0 ? "text-error" : "text-ink")}>{signedPoints(entry.points, numbers)}</td>
                    <td className="py-2 ps-2 pe-4 text-end">
                      <RowMenu
                        label={t("Actions for this entry")}
                        items={[{ label: t("Reverse…"), danger: true, hidden: entry.reversal || entry.points <= 0, onSelect: () => setDialog({ reverse: entry }) }]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {cursor && (
          <div className="flex flex-col items-center gap-2 border-t border-line px-4 py-3">
            {moreError && <p className="text-sm text-error">{moreError}</p>}
            <Button variant="secondary" size="small" disabled={loadingMore} aria-busy={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? t("Loading…") : t("Show more")}
            </Button>
          </div>
        )}
      </section>

      {dialog === "adjust" && (
        <AdjustDialog
          userId={member.id}
          name={member.name}
          onClose={() => setDialog(null)}
          onDone={async () => {
            setDialog(null);
            toast(t("Points adjusted for {name}.", { name: member.name }));
            await reload();
          }}
        />
      )}
      {dialog === "chapter" && (
        <HomeChapterDialog
          userId={member.id}
          current={data.homeChapter?.id ?? null}
          onClose={() => setDialog(null)}
          onDone={async () => {
            setDialog(null);
            toast(t("Home chapter changed for {name}.", { name: member.name }));
            await reload();
          }}
        />
      )}
      {dialog && typeof dialog === "object" && (
        <ReasonDialog
          title={t("Reverse this entry?")}
          description={t("{points} points for “{reason}” are taken back. The member sees your reason in their points history and can appeal once.", {
            points: numbers.format(dialog.reverse.points),
            reason: dialog.reverse.reason,
          })}
          confirmLabel={t("Reverse points")}
          tone="danger"
          reasonPlaceholder={t("Why the points are taken back. The member sees this.")}
          reasonHint={t("The member sees this reason. It is also kept in the audit log.")}
          minReasonLength={3}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await api(`/admin/competition/entries/${dialog.reverse.id}/reverse`, { method: "POST", body: { reason } });
            setDialog(null);
            toast(t("Entry reversed."));
            await reload();
          }}
        />
      )}
    </div>
  );
}

/** POST /admin/competition/adjust: add or take away points on one board, with a reason the member sees. */
function AdjustDialog({ userId, name, onClose, onDone }: { userId: string; name: string; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [points, setPoints] = useState<number | null>(null);
  const [board, setBoard] = useState<PointsBoard>("contributors");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  return (
    <FormModal
      title={t("Adjust points for {name}", { name })}
      description={t("The adjustment shows in the member’s points history with your reason, and counts on the board you choose.")}
      submitLabel={t("Adjust points")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        const problems: Record<string, string> = {};
        if (points === null || !Number.isInteger(points) || points < 1 || points > 100_000) problems.points = t("Enter a whole number from {min} to {max}", { min: 1, max: 100_000 });
        if (reason.trim().length < 3) problems.reason = t("Say why (at least 3 characters)");
        setFields(problems);
        if (Object.keys(problems).length || points === null) return;
        const body: PointsAdjustInput = { userId, points: direction === "add" ? points : -points, board, reason: reason.trim() };
        setBusy(true);
        setError(null);
        try {
          await api("/admin/competition/adjust", { method: "POST", body });
          onDone();
        } catch (e) {
          if (e instanceof ApiError && e.fields) setFields(e.fields);
          setError(errorMessage(e));
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label={t("Change")}
          value={direction}
          options={[
            { value: "add", label: "Add points" },
            { value: "remove", label: "Take points away" },
          ]}
          onChange={setDirection}
        />
        <NumberField label={t("Points")} value={points} nullable min={1} max={100_000} onChange={setPoints} error={fields.points} />
        <SelectField label={t("Board")} value={board} options={BOARD_OPTIONS} onChange={setBoard} error={fields.board} hint={t("Overall always includes it.")} />
      </div>
      <Field label={t("Reason")} error={fields.reason} hint={t("The member sees this in their points history.")}>
        {(id, describedBy) => (
          <textarea
            id={id}
            rows={3}
            maxLength={500}
            value={reason}
            aria-describedby={describedBy}
            aria-invalid={fields.reason ? true : undefined}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("e.g. Points for speaking at the Lagos meetup")}
            className={inputClasses(!!fields.reason, "resize-y")}
          />
        )}
      </Field>
    </FormModal>
  );
}

/** PUT /admin/competition/members/{userId}/home-chapter: admins aren't held to the change cooldown. */
function HomeChapterDialog({ userId, current, onClose, onDone }: { userId: string; current: string | null; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [chapterId, setChapterId] = useState<string | null>(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  return (
    <FormModal
      title={t("Home chapter")}
      description={t("The chapter this member competes for on chapter boards and in the Chapter Cup. They also follow it.")}
      submitLabel={t("Save home chapter")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        if (!chapterId) {
          setFieldError(t("Choose a chapter"));
          return;
        }
        setBusy(true);
        setError(null);
        try {
          await api(`/admin/competition/members/${userId}/home-chapter`, { method: "PUT", body: { chapterId } });
          onDone();
        } catch (e) {
          if (e instanceof ApiError && e.fields?.chapterId) setFieldError(e.fields.chapterId);
          setError(errorMessage(e));
          setBusy(false);
        }
      }}
    >
      <ChapterPicker label={t("Chapter")} value={chapterId} onChange={setChapterId} error={fieldError} />
    </FormModal>
  );
}

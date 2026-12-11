"use client";

import type { ReactNode } from "react";
import { RULED_ACTIONS, TIER_ORDER, type CompetitionSettings, type PointsBoard, type RuledAction, type TierKey } from "@chartermission/contracts";
import { Button, Chip, Icon } from "@chartermission/ui";
import { FormNotice, TextField } from "@/components/form-field";
import { useT } from "@/i18n/client";
import { ACTION_LABELS, ACTION_NOTES, BOARD_LABELS, COMMON_TIME_ZONES, POINTS_BOARD_LABELS, TIER_TONE, WEEKDAYS } from "@/lib/competition";
import type { ConfigSection, FieldErrors } from "@/lib/competition-settings";
import { BareText, NumberField, RowButton, SelectField, Toggle } from "./config-fields";

type S = CompetitionSettings;
/** Sections whose value is one object of fields. */
export type ObjectKey = { [K in keyof S]: S[K] extends readonly unknown[] ? never : S[K] extends object ? K : never }[keyof S];

/** What every section gets: the draft, setters and the errors by field path. */
export type SectionProps = {
  draft: S;
  saved: S;
  errors: FieldErrors;
  /** Set a top-level field (enabled, seasonName, levels, tiers…). */
  patch: <K extends keyof S>(key: K, value: S[K]) => void;
  /** Change some fields of an object section (quality, streak…). */
  sub: <K extends ObjectKey>(key: K, part: Partial<S[K]>) => void;
  setRule: (action: RuledAction, part: Partial<S["rules"][RuledAction]>) => void;
  /** Recalculate levels (POST rebuild-stats); disabled while there are unsaved changes. */
  onRebuild: () => void;
  dirty: boolean;
};

const Grid = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;

/** An error that belongs to a whole list rather than one field. */
function ListError({ message }: { message?: string }) {
  return message ? <FormNotice tone="error">{message}</FormNotice> : null;
}

/* ------------------------------------------------------------------ general */

const OTHER_ZONE = "__other__";

function TimeZoneField({ value, onChange, error }: { value: string; onChange: (zone: string) => void; error?: string }) {
  const t = useT();
  const common = (COMMON_TIME_ZONES as readonly string[]).includes(value);
  const options = [...COMMON_TIME_ZONES.map((z) => ({ value: z as string, label: z === "UTC" ? "UTC" : z.replace(/_/g, " ") })), { value: OTHER_ZONE, label: "Other time zone…" }];
  return (
    <div className="flex flex-col gap-2">
      <SelectField
        label={t("Time zone")}
        value={common ? value : OTHER_ZONE}
        options={options}
        onChange={(zone) => onChange(zone === OTHER_ZONE ? (common ? "" : value) : zone)}
        hint={common ? t("Days, weeks and months start at midnight in this zone: the daily cap, streaks and boards all follow it.") : undefined}
        error={common ? error : undefined}
      />
      {!common && (
        <TextField
          label={t("IANA time zone name")}
          value={value}
          maxLength={64}
          placeholder="Africa/Kampala"
          onChange={(e) => onChange(e.target.value.trim())}
          hint={t("For example Africa/Kampala or America/Toronto.")}
          error={error}
        />
      )}
    </div>
  );
}

export function GeneralSection({ draft, patch, errors }: SectionProps) {
  const t = useT();
  return (
    <>
      <Toggle
        checked={draft.enabled}
        onChange={(v) => patch("enabled", v)}
        label={t("The competition is on")}
        note={t("Switched off, nobody earns points and members don’t see the leaderboards. Points already earned and past results are kept.")}
      />
      <Grid>
        <TextField
          label={t("Season name")}
          value={draft.seasonName}
          maxLength={80}
          onChange={(e) => patch("seasonName", e.target.value)}
          hint={t("Shown to members on the leaderboards and How it works.")}
          error={errors.seasonName}
        />
        <TextField
          label={t("Founding season ends on")}
          type="date"
          value={draft.foundingSeasonEndsOn}
          onChange={(e) => patch("foundingSeasonEndsOn", e.target.value)}
          hint={t("The last day “Founding” statuses can be awarded.")}
          error={errors.foundingSeasonEndsOn}
        />
        <TimeZoneField value={draft.timeZone} onChange={(zone) => patch("timeZone", zone)} error={errors.timeZone} />
        <NumberField
          label={t("Daily cap")}
          value={draft.dailyCap}
          min={1}
          max={100_000}
          onChange={(v) => patch("dailyCap", v ?? NaN)}
          hint={t("Most points a member can earn in a day from actions that count towards the cap (see Points rules).")}
          error={errors.dailyCap}
        />
      </Grid>
    </>
  );
}

/* ------------------------------------------------------------------ points rules */

const BOARD_OPTIONS = (Object.keys(POINTS_BOARD_LABELS) as PointsBoard[]).map((b) => ({ value: b, label: POINTS_BOARD_LABELS[b] }));

export function RulesSection({ draft, setRule, errors }: SectionProps) {
  const t = useT();
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[820px] border-collapse text-sm">
          <caption className="sr-only">Points for each action</caption>
          <thead className="bg-muted text-label text-secondary uppercase">
            <tr>
              <th scope="col" className="py-2.5 ps-4 pe-2 text-start font-semibold">
                Action
              </th>
              <th scope="col" className="w-[64px] px-2 py-2.5 text-center font-semibold">
                On
              </th>
              <th scope="col" className="w-[110px] px-2 py-2.5 text-start font-semibold">
                Points
              </th>
              <th scope="col" className="w-[160px] px-2 py-2.5 text-start font-semibold">
                Board
              </th>
              <th scope="col" className="w-[110px] px-2 py-2.5 text-center font-semibold">
                Counts to cap
              </th>
              <th scope="col" className="w-[130px] py-2.5 ps-2 pe-4 text-start font-semibold">
                Max a day
              </th>
            </tr>
          </thead>
          <tbody>
            {RULED_ACTIONS.map((action) => {
              const rule = draft.rules[action];
              const name = t(ACTION_LABELS[action]);
              const note = ACTION_NOTES[action];
              const parked = action === "lesson_complete" || action === "course_complete";
              return (
                <tr key={action} className="border-t border-line align-top">
                  <td className="py-2.5 ps-4 pe-2">
                    <span className="flex flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                        {name}
                        {parked && (
                          <Chip tone="warning" className="px-2! py-0! text-xs!">
                            Waiting for Charter Center
                          </Chip>
                        )}
                      </span>
                      {note && <span className="text-xs text-secondary">{t(note)}</span>}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => setRule(action, { enabled: e.target.checked })}
                      aria-label={t("{name} earns points", { name })}
                      className="mt-2 size-4 accent-primary"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <NumberField
                      hideLabel
                      label={t("Points for {name}", { name })}
                      value={rule.points}
                      min={0}
                      max={10_000}
                      disabled={!rule.enabled}
                      onChange={(v) => setRule(action, { points: v ?? NaN })}
                      error={errors[`rules.${action}.points`]}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <SelectField
                      hideLabel
                      label={t("Board for {name}", { name })}
                      value={rule.board}
                      options={BOARD_OPTIONS}
                      disabled={!rule.enabled}
                      onChange={(board) => setRule(action, { board })}
                      error={errors[`rules.${action}.board`]}
                    />
                  </td>
                  <td className="px-2 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={rule.capped}
                      disabled={!rule.enabled}
                      onChange={(e) => setRule(action, { capped: e.target.checked })}
                      aria-label={t("{name} counts towards the daily cap", { name })}
                      className="mt-2 size-4 accent-primary disabled:opacity-50"
                    />
                  </td>
                  <td className="py-2 ps-2 pe-4">
                    <NumberField
                      hideLabel
                      nullable
                      label={t("Most times a day for {name}", { name })}
                      value={rule.maxPerDay}
                      min={1}
                      max={1000}
                      placeholder={t("No limit")}
                      disabled={!rule.enabled}
                      onChange={(v) => setRule(action, { maxPerDay: v })}
                      error={errors[`rules.${action}.maxPerDay`]}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <FormNotice tone="info">
        Lesson and course completions wait for the Charter Center connection: keep them off until it is live. Exam certificates from Charter Mission’s own
        exams score now. Leave “Max a day” blank for no limit beyond the daily cap. Streak bonuses are set under Streaks.
      </FormNotice>
    </>
  );
}

/* ------------------------------------------------------------------ quality */

export function QualitySection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const q = draft.quality;
  return (
    <>
      <Grid>
        <NumberField
          label={t("Shortest comment that earns points")}
          value={q.commentMinChars}
          min={0}
          max={2000}
          onChange={(v) => sub("quality", { commentMinChars: v ?? NaN })}
          hint={t("In characters. Shorter comments earn nothing. 0 = any length.")}
          error={errors["quality.commentMinChars"]}
        />
        <NumberField
          label={t("Shortest post that earns points")}
          value={q.postMinChars}
          min={0}
          max={5000}
          onChange={(v) => sub("quality", { postMinChars: v ?? NaN })}
          hint={t("In characters, for text-only posts. Posts with a photo or video always count.")}
          error={errors["quality.postMinChars"]}
        />
        <NumberField
          label={t("Reaction points from one member a day")}
          value={q.maxReactionPointsFromOneMemberPerDay}
          min={1}
          max={100}
          onChange={(v) => sub("quality", { maxReactionPointsFromOneMemberPerDay: v ?? NaN })}
          hint={t("Most reaction points one member can give another in a day. Stops reaction rings.")}
          error={errors["quality.maxReactionPointsFromOneMemberPerDay"]}
        />
      </Grid>
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle
          checked={q.ignoreOwnPostComments}
          onChange={(v) => sub("quality", { ignoreOwnPostComments: v })}
          label={t("No points for comments on your own posts")}
        />
        <Toggle
          checked={q.distinctReactorsOnly}
          onChange={(v) => sub("quality", { distinctReactorsOnly: v })}
          label={t("Each member’s reaction counts once per post")}
          note={t("Changing or removing and re-adding a reaction never scores again.")}
        />
        <Toggle
          checked={q.reverseOnRemoval}
          onChange={(v) => sub("quality", { reverseOnRemoval: v })}
          label={t("Take points back when content is removed")}
          note={t("When the member deletes a post or comment, or a moderator removes it.")}
        />
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ streaks */

export function StreakSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const s = draft.streak;
  const setMilestones = (milestones: S["streak"]["milestones"]) => sub("streak", { milestones });
  const last = s.milestones.at(-1);
  return (
    <>
      <Toggle
        checked={s.enabled}
        onChange={(v) => sub("streak", { enabled: v })}
        label={t("Streak bonuses are on")}
        note={t("Members visiting on consecutive days earn a bonus at each milestone.")}
      />
      <fieldset disabled={!s.enabled} className="flex flex-col gap-3 disabled:opacity-60">
        <legend className="mb-2 text-label text-secondary uppercase">Milestones</legend>
        <ListError message={errors["streak.milestones"]} />
        {s.milestones.length === 0 ? (
          <p className="text-sm text-secondary">No milestones: streaks are counted but earn no bonus.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {s.milestones.map((m, i) => (
              <li key={i} className="flex flex-wrap items-start gap-2">
                <span className="mt-2 w-24 text-sm text-secondary">{t("Milestone {count}", { count: i + 1 })}</span>
                <NumberField
                  hideLabel
                  className="w-28"
                  label={t("Days in a row for milestone {count}", { count: i + 1 })}
                  value={m.days}
                  min={2}
                  max={366}
                  onChange={(v) => setMilestones(s.milestones.map((x, j) => (j === i ? { ...x, days: v ?? NaN } : x)))}
                  error={errors[`streak.milestones.${i}.days`]}
                />
                <span className="mt-2 text-sm text-secondary">days →</span>
                <NumberField
                  hideLabel
                  className="w-28"
                  label={t("Bonus points for milestone {count}", { count: i + 1 })}
                  value={m.points}
                  min={0}
                  max={10_000}
                  onChange={(v) => setMilestones(s.milestones.map((x, j) => (j === i ? { ...x, points: v ?? NaN } : x)))}
                  error={errors[`streak.milestones.${i}.points`]}
                />
                <span className="mt-2 text-sm text-secondary">points</span>
                <RowButton icon="x" danger label={t("Remove milestone {count}", { count: i + 1 })} onClick={() => setMilestones(s.milestones.filter((_, j) => j !== i))} className="mt-0.5" />
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="small"
            disabled={s.milestones.length >= 12}
            onClick={() => setMilestones([...s.milestones, { days: last && Number.isFinite(last.days) ? Math.min(366, last.days + 7) : 3, points: last && Number.isFinite(last.points) ? last.points : 20 }])}
          >
            <Icon name="plus" size={16} />
            Add milestone
          </Button>
          <Button variant="ghost" size="small" disabled={s.milestones.length < 2} onClick={() => setMilestones([...s.milestones].sort((a, b) => a.days - b.days))}>
            Sort by days
          </Button>
        </div>
        <Toggle
          checked={s.repeatAfterLast}
          onChange={(v) => sub("streak", { repeatAfterLast: v })}
          label={t("Start again after the last milestone")}
          note={t("After the last milestone the cycle restarts, so a 33-day streak earns the first bonus again.")}
        />
      </fieldset>
    </>
  );
}

/* ------------------------------------------------------------------ activation & attendance */

export function ActivationSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const a = draft.activation;
  return (
    <>
      <Grid>
        <NumberField
          label={t("Profile complete (%)")}
          value={a.minProfilePercent}
          min={0}
          max={100}
          onChange={(v) => sub("activation", { minProfilePercent: v ?? NaN })}
          hint={t("How complete the invited member’s profile must be. 0 = not required.")}
          error={errors["activation.minProfilePercent"]}
        />
      </Grid>
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle checked={a.requireFirstPost} onChange={(v) => sub("activation", { requireFirstPost: v })} label={t("Has published a first post")} />
        <Toggle checked={a.requireEmailVerified} onChange={(v) => sub("activation", { requireEmailVerified: v })} label={t("Has confirmed their email")} />
      </div>
    </>
  );
}

export function AttendanceSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const a = draft.attendance;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle
          checked={a.onlineJoinClick}
          onChange={(v) => sub("attendance", { onlineJoinClick: v })}
          label={t("Joining an online event records attendance")}
          note={t("For online and hybrid events: clicking Join while the event is open.")}
        />
        <Toggle
          checked={a.inPersonSelfCheckIn}
          onChange={(v) => sub("attendance", { inPersonSelfCheckIn: v })}
          label={t("“I’m here” check-in for in-person events")}
          note={t("Registered members tap it during the event.")}
        />
      </div>
      <Grid>
        <NumberField
          label={t("Opens before the start (minutes)")}
          value={a.opensMinutesBefore}
          min={0}
          max={240}
          onChange={(v) => sub("attendance", { opensMinutesBefore: v ?? NaN })}
          error={errors["attendance.opensMinutesBefore"]}
        />
        <NumberField
          label={t("Stays open after the end (minutes)")}
          value={a.closesMinutesAfter}
          min={0}
          max={240}
          onChange={(v) => sub("attendance", { closesMinutesAfter: v ?? NaN })}
          error={errors["attendance.closesMinutesAfter"]}
        />
      </Grid>
      <p className="text-xs text-secondary">Hosts can still mark attendance themselves on the event’s registrations.</p>
    </>
  );
}

/* ------------------------------------------------------------------ levels */

export function LevelsSection({ draft, saved, patch, errors, onRebuild, dirty }: SectionProps) {
  const t = useT();
  const levels = draft.levels;
  const set = (i: number, part: Partial<S["levels"][number]>) => patch("levels", levels.map((l, j) => (j === i ? { ...l, ...part } : l)));
  const thresholdsChanged = JSON.stringify(levels.map((l) => [l.key, l.minPoints])) !== JSON.stringify(saved.levels.map((l) => [l.key, l.minPoints]));
  const sorted = levels.every((l, i) => i === 0 || !(l.minPoints < levels[i - 1]!.minPoints));
  return (
    <>
      <ListError message={errors.levels} />
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[560px] border-collapse text-sm">
          <caption className="sr-only">Levels by all-time points</caption>
          <thead className="bg-muted text-label text-secondary uppercase">
            <tr>
              <th scope="col" className="w-[180px] py-2.5 ps-4 pe-2 text-start font-semibold">
                Key
              </th>
              <th scope="col" className="px-2 py-2.5 text-start font-semibold">
                Name
              </th>
              <th scope="col" className="w-[150px] px-2 py-2.5 text-start font-semibold">
                From (points)
              </th>
              <th scope="col" className="w-[52px] py-2.5 ps-2 pe-4">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {levels.map((level, i) => (
              <tr key={i} className="border-t border-line align-top">
                <td className="py-2 ps-4 pe-2">
                  <BareText label={t("Key of level {count}", { count: i + 1 })} value={level.key} maxLength={40} onChange={(key) => set(i, { key })} error={errors[`levels.${i}.key`]} />
                </td>
                <td className="px-2 py-2">
                  <BareText label={t("Name of level {count}", { count: i + 1 })} value={level.name} maxLength={60} onChange={(name) => set(i, { name })} error={errors[`levels.${i}.name`]} />
                </td>
                <td className="px-2 py-2">
                  <NumberField
                    hideLabel
                    label={t("Points to reach level {count}", { count: i + 1 })}
                    value={level.minPoints}
                    min={0}
                    onChange={(v) => set(i, { minPoints: v ?? NaN })}
                    error={errors[`levels.${i}.minPoints`]}
                  />
                </td>
                <td className="py-2 ps-2 pe-4">
                  <RowButton icon="x" danger disabled={levels.length <= 1} label={t("Remove level {count}", { count: i + 1 })} onClick={() => patch("levels", levels.filter((_, j) => j !== i))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-secondary">
        The key is stored on members’ records and used by the Ambassador invite: lowercase letters, digits, - and _. One level must start at 0 points.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="small"
          disabled={levels.length >= 20}
          onClick={() => {
            const top = Math.max(0, ...levels.map((l) => (Number.isFinite(l.minPoints) ? l.minPoints : 0)));
            patch("levels", [...levels, { key: `level-${levels.length + 1}`, name: "", minPoints: top + 1000 }]);
          }}
        >
          <Icon name="plus" size={16} />
          Add level
        </Button>
        <Button variant="ghost" size="small" disabled={sorted} onClick={() => patch("levels", [...levels].sort((a, b) => a.minPoints - b.minPoints))}>
          Sort by points
        </Button>
      </div>
      {thresholdsChanged && (
        <FormNotice tone="warning">
          Members’ levels are stored with their totals. After saving new thresholds or keys, use Recalculate levels so every member moves to the right level.
        </FormNotice>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="secondary" size="small" disabled={dirty} onClick={onRebuild}>
          <Icon name="repeat" size={16} />
          Recalculate levels
        </Button>
        <span className="text-xs text-secondary">
          {dirty ? t("Save your changes first.") : t("Rebuilds every member’s totals, streak and level from the points history. Safe to run at any time.")}
        </span>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ eligibility */

export function EligibilitySection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const e = draft.eligibility;
  return (
    <>
      <Grid>
        <NumberField
          label={t("Account at least (days old)")}
          value={e.minAccountAgeDays}
          min={0}
          max={365}
          onChange={(v) => sub("eligibility", { minAccountAgeDays: v ?? NaN })}
          hint={t("Newer accounts earn points but don’t appear on the boards yet.")}
          error={errors["eligibility.minAccountAgeDays"]}
        />
        <NumberField
          label={t("Profile complete (%)")}
          value={e.minProfilePercent}
          min={0}
          max={100}
          onChange={(v) => sub("eligibility", { minProfilePercent: v ?? NaN })}
          error={errors["eligibility.minProfilePercent"]}
        />
      </Grid>
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle checked={e.requireEmailVerified} onChange={(v) => sub("eligibility", { requireEmailVerified: v })} label={t("Email confirmed")} />
        <Toggle
          checked={e.excludeStaff}
          onChange={(v) => sub("eligibility", { excludeStaff: v })}
          label={t("Team accounts never rank")}
          note={t("Team members show as “Team” and don’t earn points.")}
        />
        <Toggle
          checked={e.winnersMustBeVerified}
          onChange={(v) => sub("eligibility", { winnersMustBeVerified: v })}
          label={t("Winners must be verified")}
          note={t("Tier prizes (T3 and above), Top Voice and Chapter Top Voice need the green Verified badge.")}
        />
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ tiers */

function RewardsEditor({ rewards, onChange, errors, base, tierName }: { rewards: string[]; onChange: (r: string[]) => void; errors: FieldErrors; base: string; tierName: string }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2">
      <span className="text-label text-ink">Rewards</span>
      <ListError message={errors[base]} />
      {rewards.length === 0 && <p className="text-xs text-secondary">No rewards listed.</p>}
      <ul className="flex flex-col gap-1.5">
        {rewards.map((reward, i) => (
          <li key={i} className="flex items-start gap-1.5">
            <BareText
              className="flex-1"
              label={t("Reward {count} of {name}", { count: i + 1, name: tierName })}
              value={reward}
              maxLength={200}
              onChange={(v) => onChange(rewards.map((r, j) => (j === i ? v : r)))}
              error={errors[`${base}.${i}`]}
            />
            <RowButton icon="chevron-down" className="rotate-180" disabled={i === 0} label={t("Move reward {count} up", { count: i + 1 })} onClick={() => onChange(swap(rewards, i, i - 1))} />
            <RowButton icon="chevron-down" disabled={i === rewards.length - 1} label={t("Move reward {count} down", { count: i + 1 })} onClick={() => onChange(swap(rewards, i, i + 1))} />
            <RowButton icon="x" danger label={t("Remove reward {count}", { count: i + 1 })} onClick={() => onChange(rewards.filter((_, j) => j !== i))} />
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="small" className="self-start" disabled={rewards.length >= 12} onClick={() => onChange([...rewards, ""])}>
        <Icon name="plus" size={16} />
        Add reward
      </Button>
    </div>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const next = [...list];
  [next[a], next[b]] = [next[b]!, next[a]!];
  return next;
}

export function TiersSection({ draft, patch, errors }: SectionProps) {
  const t = useT();
  const order = (key: TierKey) => TIER_ORDER.indexOf(key);
  const indexed = draft.tiers.map((tier, index) => ({ tier, index })).sort((a, b) => order(a.tier.key) - order(b.tier.key));
  const set = (i: number, part: Partial<S["tiers"][number]>) => patch("tiers", draft.tiers.map((x, j) => (j === i ? { ...x, ...part } : x)));
  return (
    <>
      <p className="text-sm text-secondary">
        When a month locks, members are placed in a tier by their rank on the monthly Overall board (Africa). Ranges must not overlap.
      </p>
      <ListError message={errors.tiers} />
      <div className="flex flex-col gap-4">
        {indexed.map(({ tier, index: i }) => {
          const p = `tiers.${i}`;
          return (
            <fieldset key={tier.key} className="flex flex-col gap-4 rounded-lg border border-line p-4">
              <legend className="px-1">
                <Chip tone={TIER_TONE[tier.key]} className="px-2! py-0.5! text-xs!">
                  {tier.key}
                </Chip>
              </legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField label={t("Name")} value={tier.name} maxLength={60} onChange={(e) => set(i, { name: e.target.value })} error={errors[`${p}.name`]} />
                <NumberField label={t("From rank")} value={tier.fromRank} min={1} onChange={(v) => set(i, { fromRank: v ?? NaN })} error={errors[`${p}.fromRank`]} />
                <NumberField label={t("To rank")} value={tier.toRank} min={1} onChange={(v) => set(i, { toRank: v ?? NaN })} error={errors[`${p}.toRank`]} />
                <TextField
                  label={t("Badge")}
                  value={tier.badgeLabel}
                  maxLength={60}
                  placeholder={t("No badge")}
                  onChange={(e) => set(i, { badgeLabel: e.target.value })}
                  hint={t("Shown on the profile, e.g. “Top 10”. Leave empty for none.")}
                  error={errors[`${p}.badgeLabel`]}
                />
                <NumberField
                  label={t("Badge lasts (days)")}
                  value={tier.badgeDays}
                  min={1}
                  max={366}
                  disabled={tier.badgePermanent}
                  onChange={(v) => set(i, { badgeDays: v ?? NaN })}
                  error={errors[`${p}.badgeDays`]}
                />
                <Toggle
                  className="self-end"
                  checked={tier.badgePermanent}
                  onChange={(v) => set(i, { badgePermanent: v })}
                  label={t("Permanent badge")}
                  note={t("Stays on the profile for good.")}
                />
              </div>
              <RewardsEditor rewards={tier.rewards} onChange={(rewards) => set(i, { rewards })} errors={errors} base={`${p}.rewards`} tierName={tier.name || tier.key} />
            </fieldset>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ top voice & honours */

const BOARD_CHOICES = (Object.keys(BOARD_LABELS) as (keyof typeof BOARD_LABELS)[]).map((b) => ({ value: b, label: BOARD_LABELS[b] }));

export function HonoursSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const tv = draft.topVoice;
  const h = draft.honours;
  const tierOptions = TIER_ORDER.map((key) => {
    const tier = draft.tiers.find((x) => x.key === key);
    return { value: key, label: tier ? `${key} · ${tier.name}` : key };
  });
  return (
    <>
      <h3 className="text-label font-semibold text-ink uppercase">Top Voice</h3>
      <Toggle
        checked={tv.enabled}
        onChange={(v) => sub("topVoice", { enabled: v })}
        label={t("Name a Top Voice each month")}
        note={t("Rank 1 on the chosen monthly board. The badge lasts the days below; the “Top Voice · month” stamp stays for good.")}
      />
      <fieldset disabled={!tv.enabled} className="flex flex-col gap-4 disabled:opacity-60">
        <Grid>
          <SelectField label={t("Read from the board")} value={tv.board} options={BOARD_CHOICES} onChange={(board) => sub("topVoice", { board })} error={errors["topVoice.board"]} />
          <NumberField label={t("Badge lasts (days)")} value={tv.badgeDays} min={1} max={366} onChange={(v) => sub("topVoice", { badgeDays: v ?? NaN })} error={errors["topVoice.badgeDays"]} />
        </Grid>
        <Toggle
          checked={tv.chapterTopVoice}
          onChange={(v) => sub("topVoice", { chapterTopVoice: v })}
          label={t("Chapter Top Voices too")}
          note={t("Rank 1 on each chapter’s board for the same month.")}
        />
      </fieldset>
      <h3 className="border-t border-line pt-4 text-label font-semibold text-ink uppercase">Honours</h3>
      <Grid>
        <NumberField
          label={t("Gold frame lasts (days)")}
          value={h.goldFrameDays}
          min={0}
          max={366}
          onChange={(v) => sub("honours", { goldFrameDays: v ?? NaN })}
          hint={t("Around the photo of Rank 1, the Member of the Month. 0 = no frame.")}
          error={errors["honours.goldFrameDays"]}
        />
        <div />
        <SelectField
          label={t("Gold ring: tier or better")}
          value={h.goldRingMinTier}
          options={tierOptions}
          onChange={(goldRingMinTier) => sub("honours", { goldRingMinTier })}
          error={errors["honours.goldRingMinTier"]}
        />
        <NumberField
          label={t("Gold ring: months in a row")}
          value={h.goldRingMonths}
          min={1}
          max={12}
          onChange={(v) => sub("honours", { goldRingMonths: v ?? NaN })}
          error={errors["honours.goldRingMonths"]}
        />
        <SelectField
          label={t("Search highlight: tier or better")}
          value={h.searchHighlightMinTier}
          options={tierOptions}
          onChange={(searchHighlightMinTier) => sub("honours", { searchHighlightMinTier })}
          error={errors["honours.searchHighlightMinTier"]}
        />
        <NumberField
          label={t("Search highlight lasts (days)")}
          value={h.searchHighlightDays}
          min={0}
          max={366}
          onChange={(v) => sub("honours", { searchHighlightDays: v ?? NaN })}
          hint={t("Highlighted in member search. 0 = off.")}
          error={errors["honours.searchHighlightDays"]}
        />
      </Grid>
    </>
  );
}

/* ------------------------------------------------------------------ schedule */

export function ScheduleSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const s = draft.schedule;
  return (
    <>
      <Grid>
        <SelectField
          label={t("The week starts on")}
          value={s.weekStartsOn}
          options={WEEKDAYS.map((day, i) => ({ value: i + 1, label: day }))}
          onChange={(weekStartsOn) => sub("schedule", { weekStartsOn })}
          hint={t("The weekly board resets at midnight on this day.")}
          error={errors["schedule.weekStartsOn"]}
        />
        <NumberField
          label={t("Last week’s top members on the home page")}
          value={s.homeWeeklyTopN}
          min={0}
          max={50}
          onChange={(v) => sub("schedule", { homeWeeklyTopN: v ?? NaN })}
          hint={t("0 hides the list.")}
          error={errors["schedule.homeWeeklyTopN"]}
        />
        <NumberField
          label={t("Review window (working days)")}
          value={s.reviewWorkingDays}
          min={0}
          max={10}
          onChange={(v) => sub("schedule", { reviewWorkingDays: v ?? NaN })}
          hint={t("After a month locks on the 1st, the team has this long to review it before results can be published.")}
          error={errors["schedule.reviewWorkingDays"]}
        />
      </Grid>
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle
          checked={s.autoPublish}
          onChange={(v) => sub("schedule", { autoPublish: v })}
          label={t("Publish automatically")}
          note={t("When the review window ends with no open flags. Otherwise someone publishes from Monthly review.")}
        />
        <Toggle
          checked={s.fridayThanks}
          onChange={(v) => sub("schedule", { fridayThanks: v })}
          label={t("Friday thank-you list")}
          note={t("A draft post thanking the week’s top members, added to the content calendar every Friday.")}
        />
      </div>
      <Grid>
        <NumberField
          label={t("Members thanked on Friday")}
          value={s.fridayThanksTopN}
          min={1}
          max={50}
          disabled={!s.fridayThanks}
          onChange={(v) => sub("schedule", { fridayThanksTopN: v ?? NaN })}
          error={errors["schedule.fridayThanksTopN"]}
        />
      </Grid>
    </>
  );
}

/* ------------------------------------------------------------------ fair play */

export function FairPlaySection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const f = draft.fairPlay;
  return (
    <>
      <Grid>
        <NumberField
          label={t("Ranks reviewed each month")}
          value={f.reviewTopN}
          min={1}
          max={200}
          onChange={(v) => sub("fairPlay", { reviewTopN: v ?? NaN })}
          hint={t("The top of each monthly board shown in Monthly review.")}
          error={errors["fairPlay.reviewTopN"]}
        />
        <NumberField
          label={t("Spike alert (× daily average)")}
          value={f.spikeMultiplier}
          min={1}
          max={50}
          step={0.5}
          onChange={(v) => sub("fairPlay", { spikeMultiplier: v ?? NaN })}
          hint={t("Flag a member whose last 3 days earned more than this many times their daily average for the month.")}
          error={errors["fairPlay.spikeMultiplier"]}
        />
      </Grid>
      <Toggle
        checked={f.appealsEnabled}
        onChange={(v) => sub("fairPlay", { appealsEnabled: v })}
        label={t("Members can appeal a reversal")}
        note={t("Once per reversal, from their points history.")}
      />
      <Grid>
        <NumberField
          label={t("Appeal window (days)")}
          value={f.appealWindowDays}
          min={1}
          max={90}
          disabled={!f.appealsEnabled}
          onChange={(v) => sub("fairPlay", { appealWindowDays: v ?? NaN })}
          error={errors["fairPlay.appealWindowDays"]}
        />
      </Grid>
    </>
  );
}

/* ------------------------------------------------------------------ chapter cup, ambassador invite, fast-track, home chapter */

export function ChapterCupSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const c = draft.chapterCup;
  return (
    <>
      <Toggle checked={c.enabled} onChange={(v) => sub("chapterCup", { enabled: v })} label={t("Run the Chapter Cup")} note={t("Ranked monthly with the results.")} />
      <Grid>
        <NumberField
          label={t("Active members a chapter needs")}
          value={c.minActiveMembers}
          min={1}
          max={10_000}
          disabled={!c.enabled}
          onChange={(v) => sub("chapterCup", { minActiveMembers: v ?? NaN })}
          hint={t("Smaller chapters are listed but don’t rank.")}
          error={errors["chapterCup.minActiveMembers"]}
        />
        <NumberField
          label={t("Points that make a member active")}
          value={c.activeMinPoints}
          min={1}
          max={10_000}
          disabled={!c.enabled}
          onChange={(v) => sub("chapterCup", { activeMinPoints: v ?? NaN })}
          hint={t("Earned in the month, counted for their home chapter.")}
          error={errors["chapterCup.activeMinPoints"]}
        />
      </Grid>
    </>
  );
}

export function AmbassadorInviteSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const a = draft.ambassadorInvite;
  const options = draft.levels.map((l) => ({ value: l.key, label: l.name ? `${l.name} (${l.key})` : l.key }));
  return (
    <>
      <Toggle
        checked={a.enabled}
        onChange={(v) => sub("ambassadorInvite", { enabled: v })}
        label={t("Invite top members to apply")}
        note={t("They get an invitation to apply as a Founding Ambassador when they reach either goal below.")}
      />
      <Grid>
        <SelectField
          label={t("On reaching the level")}
          value={a.levelKey}
          options={options}
          disabled={!a.enabled}
          onChange={(levelKey) => sub("ambassadorInvite", { levelKey })}
          error={errors["ambassadorInvite.levelKey"]}
        />
        <NumberField
          label={t("Or after activated invitees")}
          value={a.activatedInvitees}
          min={1}
          max={10_000}
          disabled={!a.enabled}
          onChange={(v) => sub("ambassadorInvite", { activatedInvitees: v ?? NaN })}
          error={errors["ambassadorInvite.activatedInvitees"]}
        />
      </Grid>
    </>
  );
}

export function FastTrackSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const f = draft.verifiedFastTrack;
  return (
    <>
      <Toggle
        checked={f.enabled}
        onChange={(v) => sub("verifiedFastTrack", { enabled: v })}
        label={t("Offer a quick identity check")}
        note={t("Unverified members in last week’s top ranks are invited to verify, so they can win prizes.")}
      />
      <Grid>
        <NumberField
          label={t("Last week’s top")}
          value={f.topN}
          min={1}
          max={100}
          disabled={!f.enabled}
          onChange={(v) => sub("verifiedFastTrack", { topN: v ?? NaN })}
          error={errors["verifiedFastTrack.topN"]}
        />
      </Grid>
    </>
  );
}

export function HomeChapterSection({ draft, sub, errors }: SectionProps) {
  const t = useT();
  const h = draft.homeChapter;
  return (
    <>
      <Toggle
        checked={h.required}
        onChange={(v) => sub("homeChapter", { required: v })}
        label={t("Members must choose a home chapter")}
        note={t("Asked on sign-in until they do. Choosing it also follows the chapter. Chapter boards and the Chapter Cup use it.")}
      />
      <Grid>
        <NumberField
          label={t("Days between changes")}
          value={h.changeCooldownDays}
          min={0}
          max={366}
          onChange={(v) => sub("homeChapter", { changeCooldownDays: v ?? NaN })}
          hint={t("0 = members can change it any time. Admins can always change it from Member points.")}
          error={errors["homeChapter.changeCooldownDays"]}
        />
      </Grid>
    </>
  );
}

export const SECTION_BODIES: Record<ConfigSection, (props: SectionProps) => ReactNode> = {
  general: GeneralSection,
  rules: RulesSection,
  quality: QualitySection,
  streak: StreakSection,
  activation: ActivationSection,
  attendance: AttendanceSection,
  levels: LevelsSection,
  eligibility: EligibilitySection,
  tiers: TiersSection,
  honours: HonoursSection,
  schedule: ScheduleSection,
  fairPlay: FairPlaySection,
  chapterCup: ChapterCupSection,
  ambassadorInvite: AmbassadorInviteSection,
  verifiedFastTrack: FastTrackSection,
  homeChapter: HomeChapterSection,
};

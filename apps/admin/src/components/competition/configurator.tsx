"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { COMPETITION_DEFAULTS, type CompetitionSettings, type RuledAction } from "@chartermission/contracts";
import { Button, Icon, cn } from "@chartermission/ui";
import { FormNotice } from "@/components/form-field";
import { ReasonDialog } from "@/components/reason-dialog";
import { DateTime } from "@/components/time";
import { toast } from "@/components/toast";
import { useT } from "@/i18n/client";
import { ApiError, api, errorMessage } from "@/lib/api/client";
import { isKnownTimeZone } from "@/lib/competition";
import { CONFIG_SECTIONS, errorsBySection, sectionOf, validateSettings, type ConfigSection, type FieldErrors } from "@/lib/competition-settings";
import { ConfigCard } from "./config-fields";
import { SECTION_BODIES, type ObjectKey, type SectionProps } from "./config-sections";

type S = CompetitionSettings;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Lists are saved in order: levels by points, streak milestones by days. */
function tidy(draft: S): S {
  return {
    ...draft,
    seasonName: draft.seasonName.trim(),
    timeZone: draft.timeZone.trim(),
    levels: [...draft.levels].map((l) => ({ ...l, key: l.key.trim(), name: l.name.trim() })).sort((a, b) => a.minPoints - b.minPoints),
    streak: { ...draft.streak, milestones: [...draft.streak.milestones].sort((a, b) => a.days - b.days) },
    tiers: draft.tiers.map((tier) => ({ ...tier, name: tier.name.trim(), badgeLabel: tier.badgeLabel.trim(), rewards: tier.rewards.map((r) => r.trim()).filter(Boolean) })),
  };
}

/**
 * The competition configurator (GET/PUT /admin/competition/settings): every number of
 * CompetitionSettings, in sections. Checked with the contract's schema before saving; the API's
 * own field errors are shown the same way. One Save for everything, with a guard against leaving
 * with unsaved changes, and Reset to defaults (POST settings/reset).
 */
export function CompetitionConfigurator({ initial }: { initial: S }) {
  const t = useT();
  const [draft, setDraft] = useState<S>(initial);
  const [saved, setSaved] = useState<S>(initial);
  const [section, setSection] = useState<ConfigSection>("general");
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"reset" | "rebuild" | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const dirty = !same(draft, saved);

  // Problems are shown as soon as there is one in a field that was changed, and everywhere after a save attempt.
  const clientErrors = useMemo(() => {
    const errors = validateSettings(draft, t) ?? {};
    if (draft.timeZone.trim() && !errors.timeZone && !isKnownTimeZone(draft.timeZone.trim())) errors.timeZone = t("Unknown time zone. Use a name such as Africa/Lagos.");
    return errors;
  }, [draft, t]);
  const shownClientErrors = useMemo(() => {
    if (attempted) return clientErrors;
    const out: FieldErrors = {};
    for (const [path, message] of Object.entries(clientErrors)) if (changedAt(draft, saved, path)) out[path] = message;
    return out;
  }, [attempted, clientErrors, draft, saved]);
  const errors = { ...serverErrors, ...shownClientErrors };
  const counts = errorsBySection(errors);

  // Unsaved changes: the browser asks before the tab closes, and links inside the console ask first.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!link || link.getAttribute("target") === "_blank" || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
      if (!window.confirm(t("You have unsaved changes in the configurator. Leave without saving?"))) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, t]);

  const change = (next: (d: S) => S) => {
    setDraft(next);
    setFailure(null);
    if (Object.keys(serverErrors).length) setServerErrors({});
  };
  const props: SectionProps = {
    draft,
    saved,
    errors,
    dirty,
    patch: (key, value) => change((d) => ({ ...d, [key]: value })),
    sub: <K extends ObjectKey>(key: K, part: Partial<S[K]>) => change((d) => ({ ...d, [key]: { ...(d[key] as object), ...part } }) as S),
    setRule: (action: RuledAction, part) => change((d) => ({ ...d, rules: { ...d.rules, [action]: { ...d.rules[action], ...part } } })),
    onRebuild: () => setConfirm("rebuild"),
  };

  function showFirstError(errs: FieldErrors) {
    const first = CONFIG_SECTIONS.find((s) => Object.keys(errs).some((path) => sectionOf(path) === s.key));
    if (first) setSection(first.key);
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function save() {
    const next = tidy(draft);
    setAttempted(true);
    const problems = validateSettings(next, t) ?? {};
    if (!isKnownTimeZone(next.timeZone)) problems.timeZone ??= t("Unknown time zone. Use a name such as Africa/Lagos.");
    if (Object.keys(problems).length) {
      setFailure(t("Fix the highlighted fields to save the settings."));
      showFirstError(problems);
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const result = await api<S>("/admin/competition/settings", { method: "PUT", body: next });
      setDraft(result);
      setSaved(result);
      setServerErrors({});
      setAttempted(false);
      setSavedAt(new Date().toISOString());
      toast(t("Competition settings saved. They apply straight away."));
    } catch (e) {
      if (e instanceof ApiError && e.fields && Object.keys(e.fields).length) {
        setServerErrors(e.fields);
        showFirstError(e.fields);
      }
      setFailure(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const current = CONFIG_SECTIONS.find((s) => s.key === section)!;
  const Body = SECTION_BODIES[section];
  const totalErrors = Object.keys(errors).length;

  return (
    <div ref={top} className="flex scroll-mt-24 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-secondary">
          {draft.enabled ? t("The competition is on.") : t("The competition is switched off.")}{" "}
          {t("Changes apply as soon as they are saved and are recorded in the audit log.")}
        </p>
        <Button variant="secondary" size="small" disabled={busy} onClick={() => setConfirm("reset")}>
          <Icon name="repeat" size={16} />
          Reset to defaults
        </Button>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label={t("Configurator sections")} className="lg:sticky lg:top-[80px]">
          <ul className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-0.5 lg:rounded-card lg:border lg:border-line lg:bg-card lg:p-2">
            {CONFIG_SECTIONS.map((s) => {
              const on = s.key === section;
              const count = counts[s.key] ?? 0;
              return (
                <li key={s.key}>
                  <button
                    type="button"
                    aria-current={on ? "true" : undefined}
                    onClick={() => setSection(s.key)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-full border px-3 py-1.5 text-start text-sm lg:rounded-lg lg:border-0",
                      on ? "border-primary bg-primary text-inverse lg:bg-primary-tint lg:font-medium lg:text-primary" : "border-line bg-card text-body hover:bg-muted lg:bg-transparent",
                    )}
                  >
                    <span className="truncate">{t(s.label)}</span>
                    {count > 0 && (
                      <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-error px-1.5 text-xs font-semibold text-inverse">
                        {count}
                        <span className="sr-only"> {t("to fix")}</span>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-4">
          <ConfigCard id={`section-${section}`} title={t(current.label)} description={t(current.description)}>
            <Body {...props} />
          </ConfigCard>
          {errors._ && <FormNotice tone="error">{errors._}</FormNotice>}
        </div>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-card/95 px-4 py-3 backdrop-blur sm:-mx-7 sm:px-7">
        <p className="flex items-center gap-2 text-sm" aria-live="polite">
          {failure ? (
            <span className="flex items-center gap-1.5 text-error">
              <Icon name="alert" size={16} />
              {failure}
              {totalErrors > 0 && ` ${t("{count} fields to fix.", { count: totalErrors })}`}
            </span>
          ) : dirty ? (
            <span className="flex items-center gap-1.5 text-ink">
              <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
              {t("Unsaved changes")}
            </span>
          ) : savedAt ? (
            <span className="flex items-center gap-1.5 text-secondary">
              <Icon name="check" size={16} className="text-success" />
              {t("Saved")} <DateTime iso={savedAt} />
            </span>
          ) : (
            <span className="text-secondary">{t("No changes")}</span>
          )}
        </p>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="small"
            disabled={!dirty || busy}
            onClick={() => {
              setDraft(saved);
              setServerErrors({});
              setAttempted(false);
              setFailure(null);
            }}
          >
            Discard changes
          </Button>
          <Button size="small" disabled={!dirty || busy} aria-busy={busy} onClick={() => void save()}>
            {busy ? t("Saving…") : t("Save settings")}
          </Button>
        </div>
      </div>

      {confirm === "reset" && (
        <ReasonDialog
          title={t("Reset every setting to the defaults?")}
          description={t(
            "Points, caps, levels, tiers, schedule and every other setting go back to the Founding Season defaults from the guide. Points already earned are kept. Unsaved changes here are lost.",
          )}
          confirmLabel={t("Reset to defaults")}
          tone="danger"
          reasonField="none"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            const result = (await api<S | undefined>("/admin/competition/settings/reset", { method: "POST" })) ?? COMPETITION_DEFAULTS;
            setDraft(result);
            setSaved(result);
            setServerErrors({});
            setAttempted(false);
            setFailure(null);
            setSavedAt(new Date().toISOString());
            setConfirm(null);
            toast(t("Settings reset to the defaults."));
          }}
        />
      )}
      {confirm === "rebuild" && (
        <ReasonDialog
          title={t("Recalculate levels and totals?")}
          description={t("Every member’s totals, streak and level are rebuilt from the points history with the saved settings. It can take a minute on a large community; members see the result when it finishes.")}
          confirmLabel={t("Recalculate")}
          reasonField="none"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await api("/admin/competition/rebuild-stats", { method: "POST" });
            setConfirm(null);
            toast(t("Levels and totals recalculated."));
          }}
        />
      )}
    </div>
  );
}

/** Whether the value at a path differs from the saved settings (so its error is worth showing before Save). */
function changedAt(draft: unknown, saved: unknown, path: string): boolean {
  let a: unknown = draft;
  let b: unknown = saved;
  const parts = path === "_" ? [] : path.split(".");
  for (const part of parts) {
    a = a && typeof a === "object" ? (a as Record<string, unknown>)[part] : undefined;
    b = b && typeof b === "object" ? (b as Record<string, unknown>)[part] : undefined;
  }
  return !same(a, b) || (typeof a === "number" && Number.isNaN(a));
}

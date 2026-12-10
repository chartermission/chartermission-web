import { CompetitionSettings } from "@chartermission/contracts";
import type { Translate } from "@/i18n/translate";

/*
 * The configurator's sections and its validation: the same zod schema the API uses
 * (CompetitionSettings.safeParse), with the messages made readable and each error filed under
 * the section that holds the field, so the section list can show where something needs fixing.
 */

export type ConfigSection =
  | "general"
  | "rules"
  | "quality"
  | "streak"
  | "activation"
  | "attendance"
  | "levels"
  | "eligibility"
  | "tiers"
  | "honours"
  | "schedule"
  | "fairPlay"
  | "chapterCup"
  | "ambassadorInvite"
  | "verifiedFastTrack"
  | "homeChapter";

export const CONFIG_SECTIONS: { key: ConfigSection; label: string; description: string }[] = [
  { key: "general", label: "General", description: "Switch the competition on or off, name the season and set the day boundaries." },
  { key: "rules", label: "Points rules", description: "What each action earns, on which board, and how often a day." },
  { key: "quality", label: "Quality & anti-gaming", description: "Rules that stop low-effort points." },
  { key: "streak", label: "Streaks", description: "Bonus points for visiting several days in a row." },
  { key: "activation", label: "Invites & activation", description: "When an invited member counts as activated, earning the inviter the second award." },
  { key: "attendance", label: "Event attendance", description: "How attendance is recorded without the host marking it." },
  { key: "levels", label: "Levels", description: "Levels by all-time points, shown on profiles." },
  { key: "eligibility", label: "Eligibility", description: "Who appears on the boards, and who can win." },
  { key: "tiers", label: "Tiers", description: "Monthly rank bands and what each brings." },
  { key: "honours", label: "Top Voice & honours", description: "Top Voice, the gold frame, the gold ring and search highlights." },
  { key: "schedule", label: "Schedule", description: "When the week starts, the review window and publishing." },
  { key: "fairPlay", label: "Fair play", description: "Monthly review of the top ranks and appeals." },
  { key: "chapterCup", label: "Chapter Cup", description: "Chapters ranked by average points per active member." },
  { key: "ambassadorInvite", label: "Ambassador invite", description: "Invite top members to apply as Founding Ambassadors." },
  { key: "verifiedFastTrack", label: "Verified fast-track", description: "Invite unverified top members to a quick identity check." },
  { key: "homeChapter", label: "Home chapter", description: "The chapter a member competes for." },
];

/** Field path ("rules.post.points") → message. */
export type FieldErrors = Record<string, string>;

/** The section a field path belongs to (top-level fields are General; topVoice sits with honours). */
export function sectionOf(path: string): ConfigSection {
  const head = path.split(".")[0] ?? "";
  if (head === "topVoice") return "honours";
  if ((CONFIG_SECTIONS as { key: string }[]).some((s) => s.key === head)) return head as ConfigSection;
  return "general";
}

type Issue = { code: string; path: PropertyKey[]; message: string; minimum?: unknown; maximum?: unknown; origin?: string; expected?: string; format?: string };

function readable(issue: Issue, t: Translate): string {
  const origin = issue.origin;
  switch (issue.code) {
    case "invalid_type":
      return issue.expected === "number" ? t("Enter a number") : t("This field is required");
    case "too_small":
      if (origin === "number") return t("At least {min}", { min: Number(issue.minimum) });
      if (origin === "string") return Number(issue.minimum) <= 1 ? t("This field is required") : t("At least {min} characters", { min: Number(issue.minimum) });
      if (origin === "array") return t("Add at least {min}", { min: Number(issue.minimum) });
      break;
    case "too_big":
      if (origin === "number") return t("At most {max}", { max: Number(issue.maximum) });
      if (origin === "string") return t("At most {max} characters", { max: Number(issue.maximum) });
      if (origin === "array") return t("No more than {max}", { max: Number(issue.maximum) });
      break;
    case "invalid_format":
      if (issue.path.at(-1) === "foundingSeasonEndsOn") return t("Choose a date");
      break;
    case "invalid_value":
      return t("Choose one of the options");
  }
  return t(issue.message);
}

/** Validates the draft with the contract's schema. Returns null when it can be saved. */
export function validateSettings(draft: unknown, t: Translate): FieldErrors | null {
  const parsed = CompetitionSettings.safeParse(draft);
  if (parsed.success) return null;
  const errors: FieldErrors = {};
  for (const issue of parsed.error.issues as unknown as Issue[]) {
    const key = issue.path.map(String).join(".") || "_";
    errors[key] ??= readable(issue, t);
  }
  return errors;
}

/** How many errors each section holds. */
export function errorsBySection(errors: FieldErrors): Partial<Record<ConfigSection, number>> {
  const out: Partial<Record<ConfigSection, number>> = {};
  for (const key of Object.keys(errors)) {
    const section = sectionOf(key);
    out[section] = (out[section] ?? 0) + 1;
  }
  return out;
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, Icon, Panel } from "@chartermission/ui";
import { FormAlert } from "@/components/auth/fields";
import { ChapterPicker } from "@/components/chapters/chapter-picker";
import { forgetChapters } from "@/components/chapters/chapter-list";
import { Dialog, closeDialog } from "@/components/social/dialog";
import { errorMessage } from "@/components/social/error-message";
import { absoluteDate } from "@/components/social/format";
import { toast } from "@/components/social/toast";
import { useNow } from "@/components/events/use-viewer-zone";
import { api } from "@/lib/api/client";
import { usePathname, useIntlTag, useT } from "@/i18n/client";
import type { HomeChapterState } from "./format";

/*
 * The member's home chapter (GET/PUT /me/home-chapter): it decides the chapter board they're on
 * and the chapter their points count for in the Chapter Cup. Choosing one also follows it.
 */

async function saveHomeChapter(chapterId: string): Promise<HomeChapterState> {
  const state = await api<HomeChapterState>("/me/home-chapter", { method: "PUT", body: { chapterId } });
  // "Your chapters" in every picker now includes it (choosing follows the chapter).
  forgetChapters();
  return state;
}

/** True while the cooldown since the last change is running. */
function inCooldown(state: HomeChapterState, now: number) {
  return !!state.canChangeAt && Date.parse(state.canChangeAt) > now;
}

/* ------------------------------------------------------------------ sign-in prompt */

const DISMISSED_KEY = "cm:home-chapter-prompt-dismissed";
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function readDismissed() {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}
function dismissForSession() {
  try {
    sessionStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // Private mode: it just asks again on the next page.
  }
  listeners.forEach((listener) => listener());
}

/** Pages where the prompt would get in the way of something the member must finish first. */
const QUIET_PATHS = ["/onboarding", "/settings", "/accept-policies"];

/**
 * Asks a member without a home chapter to choose one (when the competition requires it). It
 * blocks the page like any dialog, but "Later" puts it away until the next visit (this tab session).
 */
export function HomeChapterPrompt({ initial, homeCountry }: { initial: HomeChapterState; homeCountry: string | null }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  // Hidden on the server and until the browser has said whether it was put away this session.
  const dismissed = useSyncExternalStore(subscribe, readDismissed, () => true);
  const [done, setDone] = useState(false);
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!initial.required || initial.homeChapter || dismissed || done) return null;
  if (QUIET_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`))) return null;

  async function save(from: HTMLElement) {
    if (!chapterId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const state = await saveHomeChapter(chapterId);
      setDone(true);
      toast.success(state.homeChapter ? t("{chapter} is now your home chapter.", { chapter: state.homeChapter.name }) : t("Home chapter saved."));
      closeDialog(from);
      router.refresh();
    } catch (e) {
      setBusy(false);
      setError(errorMessage(e));
    }
  }

  return (
    <Dialog
      title={t("Choose your home chapter")}
      description={t("Your home chapter decides which chapter board you’re on and which chapter your points count for in the Chapter Cup. Diaspora chapters count too.")}
      onClose={() => {
        if (!done) dismissForSession();
      }}
      footer={
        <>
          <Button variant="secondary" onClick={(e) => closeDialog(e.currentTarget)}>
            {t("Later")}
          </Button>
          <Button onClick={(e) => save(e.currentTarget)} disabled={!chapterId || busy} aria-busy={busy || undefined}>
            {busy ? t("Saving…") : t("Save home chapter")}
          </Button>
        </>
      }
    >
      {error && <FormAlert tone="error">{error}</FormAlert>}
      <ChapterPicker
        label={t("Home chapter")}
        title={t("Choose your home chapter")}
        placeholder={t("No chapter chosen yet.")}
        homeCountry={homeCountry}
        value={chapterId}
        onChange={setChapterId}
      />
      <p className="flex items-start gap-2 text-xs text-secondary">
        <Icon name="info" size={14} className="mt-0.5 shrink-0" />
        {t("You’ll follow the chapter you choose. You can change it later in Settings, though not too often.")}
      </p>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ settings card */

/** Settings → Account: the current home chapter, when it can change, and a way to change it. */
export function HomeChapterSettings({ initial, homeCountry }: { initial: HomeChapterState | null; homeCountry: string | null }) {
  const t = useT();
  const intl = useIntlTag();
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [chapterId, setChapterId] = useState<string | null>(initial?.homeChapter?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const now = useNow();

  if (!state) {
    return (
      <Panel id="home-chapter" className="flex scroll-mt-24 flex-col gap-2 p-5">
        <h2 className="text-h3 text-ink">Home chapter</h2>
        <p className="text-sm text-secondary">Your home chapter didn’t load. Reload the page to try again.</p>
      </Panel>
    );
  }

  const locked = inCooldown(state, now);

  async function save() {
    if (!chapterId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await saveHomeChapter(chapterId);
      setState(next);
      setEditing(false);
      setNotice(next.homeChapter ? t("{chapter} is now your home chapter.", { chapter: next.homeChapter.name }) : t("Home chapter saved."));
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel id="home-chapter" aria-labelledby="home-chapter-heading" className="flex scroll-mt-24 flex-col px-5 py-2">
      <div className="flex flex-col gap-0.5 py-3">
        <h2 id="home-chapter-heading" className="text-h3 text-ink">
          Home chapter
        </h2>
        <p className="text-xs text-secondary">The chapter board you’re on and the chapter your points count for in the Chapter Cup.</p>
      </div>
      <div className="flex flex-col gap-3 border-t border-line py-4">
        {error && <FormAlert tone="error">{error}</FormAlert>}
        {notice && !editing && <FormAlert tone="success">{notice}</FormAlert>}
        {!editing ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              {state.homeChapter ? (
                <Link href={`/chapters/${state.homeChapter.slug}`} className="flex items-center gap-1.5 text-sm font-medium text-ink hover:underline">
                  <Icon name="globe" size={16} className="text-primary" />
                  {state.homeChapter.name}
                </Link>
              ) : (
                <p className="text-sm font-medium text-ink">{state.required ? t("Not chosen yet: choose one to appear on a chapter board.") : t("Not chosen yet.")}</p>
              )}
              {locked && state.canChangeAt && <p className="text-xs text-secondary">{t("You can change it again on {date}.", { date: absoluteDate(intl, state.canChangeAt) })}</p>}
            </div>
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setEditing(true);
                setNotice(null);
              }}
              disabled={locked}
            >
              <Icon name={state.homeChapter ? "edit" : "plus"} size={14} />
              {state.homeChapter ? t("Change") : t("Choose")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <ChapterPicker label={t("Home chapter")} title={t("Choose your home chapter")} homeCountry={homeCountry} value={chapterId} onChange={setChapterId} />
            <p className="text-xs text-secondary">You’ll follow the chapter you choose. After a change you have to wait a while before changing it again.</p>
            <div className="flex gap-2.5">
              <Button size="small" onClick={save} disabled={!chapterId || chapterId === state.homeChapter?.id || busy} aria-busy={busy || undefined}>
                {busy ? t("Saving…") : t("Save")}
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={() => {
                  setEditing(false);
                  setChapterId(state.homeChapter?.id ?? null);
                  setError(null);
                }}
              >
                {t("Cancel")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ onboarding */

/**
 * Onboarding's community step: pick the home chapter right there. Saves as soon as one is chosen
 * and tells the step, so the chapter also shows among the ones followed.
 */
export function HomeChapterField({ homeCountry, onChosen }: { homeCountry?: string | null; onChosen?: (chapterId: string) => void }) {
  const t = useT();
  const [state, setState] = useState<HomeChapterState | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow();

  useEffect(() => {
    let alive = true;
    api<HomeChapterState>("/me/home-chapter").then(
      (next) => alive && setState(next),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  // Not offered when the endpoint isn't there (competition off) or once chosen and locked.
  if (failed) return null;

  async function choose(chapterId: string | null) {
    if (!chapterId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await saveHomeChapter(chapterId);
      setState(next);
      onChosen?.(chapterId);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
      <ChapterPicker
        label={t("Your home chapter")}
        title={t("Choose your home chapter")}
        hint={t("The chapter you count for on the chapter board and in the Chapter Cup.")}
        placeholder={state ? t("No chapter chosen yet.") : t("Loading…")}
        homeCountry={homeCountry}
        value={state?.homeChapter?.id ?? null}
        onChange={choose}
        disabled={!state || busy || inCooldown(state, now)}
      />
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
    </div>
  );
}

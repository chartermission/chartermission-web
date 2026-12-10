"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { AdminMemberPoints, AdminMembersPage } from "@chartermission/contracts";
import { Avatar, Icon, cn } from "@chartermission/ui";
import { inputClasses } from "@/components/form-field";
import { NoTranslate } from "@/i18n/auto";
import { useT } from "@/i18n/client";
import { api, errorMessage } from "@/lib/api/client";

/** The member a picker holds. */
export type PickedMember = { id: string; name: string; handle: string; avatarUrl: string | null };

const SEARCH_DELAY_MS = 250;

/**
 * Finds one member by name, @handle or email (GET /admin/members?q=). When that list isn't open to
 * the admin, Enter looks the @handle up in the competition instead (GET /admin/competition/members/{handle}).
 */
export function MemberPicker({
  label,
  value,
  onChange,
  error,
  hint,
}: {
  label: string;
  value: PickedMember | null;
  onChange: (member: PickedMember | null) => void;
  error?: string | null;
  hint?: string;
}) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PickedMember[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);

  useEffect(() => {
    const q = query.trim().replace(/^@/, "");
    if (q.length < 2) return;
    const mine = ++request.current;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const page = await api<AdminMembersPage>("/admin/members", { query: { q, limit: 8 } });
        if (mine !== request.current) return;
        setResults(page.items.map((m) => ({ id: m.id, name: m.name, handle: m.handle, avatarUrl: m.avatarUrl })));
        setSearchError(null);
        setActive(0);
      } catch (e) {
        if (mine !== request.current) return;
        setResults(null);
        setSearchError(errorMessage(e));
      } finally {
        if (mine === request.current) setLoading(false);
      }
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function lookUpHandle() {
    const handle = query.trim().replace(/^@/, "");
    if (!handle) return;
    setLoading(true);
    try {
      const found = await api<AdminMemberPoints>(`/admin/competition/members/${encodeURIComponent(handle)}`);
      pick({ id: found.member.id, name: found.member.name, handle: found.member.handle, avatarUrl: found.member.avatarUrl });
    } catch (e) {
      setSearchError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  function pick(member: PickedMember) {
    onChange(member);
    setQuery("");
    setResults(null);
    setSearchError(null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" && results?.length) {
      e.preventDefault();
      setActive((a) => (a + 1) % results.length);
    } else if (e.key === "ArrowUp" && results?.length) {
      e.preventDefault();
      setActive((a) => (a - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = results?.[active];
      if (chosen) pick(chosen);
      else void lookUpHandle();
    } else if (e.key === "Escape" && results) {
      e.preventDefault();
      setResults(null);
    }
  }

  const describedBy = error ? `${id}-error` : `${id}-hint`;
  const showResults = query.trim().length >= 2 && results !== null;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-input`} className="text-label text-ink">
        {label}
      </label>
      {value ? (
        <div className="flex items-center gap-2 rounded-lg border border-line-strong px-3 py-2">
          <Avatar name={value.name} size={24} src={value.avatarUrl ?? undefined} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-ink">
              <NoTranslate>{value.name}</NoTranslate>
            </span>
            <span className="truncate text-xs text-secondary">@{value.handle}</span>
          </span>
          <button type="button" id={`${id}-input`} onClick={() => onChange(null)} className="rounded-md px-2 py-1 text-sm font-medium text-primary hover:bg-primary-tint-2">
            Change
          </button>
        </div>
      ) : (
        <div className="relative">
          <Icon name="search" size={16} className="pointer-events-none absolute inset-y-0 start-3 my-auto h-fit text-secondary" />
          <input
            id={`${id}-input`}
            type="search"
            role="combobox"
            autoComplete="off"
            aria-expanded={showResults}
            aria-controls={`${id}-list`}
            aria-activedescendant={showResults && results?.[active] ? `${id}-opt-${active}` : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim().length < 2) setResults(null);
            }}
            onKeyDown={onKeyDown}
            placeholder={t("Name, @handle or email")}
            className={inputClasses(!!error, "ps-9")}
          />
          {showResults && (
            <ul
              id={`${id}-list`}
              role="listbox"
              aria-label={t("Matching members")}
              className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-lg border border-line bg-card py-1 shadow-[0_8px_28px_rgba(25,37,80,0.18)]"
            >
              {results.length === 0 ? (
                <li className="px-3 py-2 text-sm text-secondary">{t("No members match “{submitted}”.", { submitted: query.trim() })}</li>
              ) : (
                results.map((m, i) => (
                  <li
                    key={m.id}
                    id={`${id}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(m);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={cn("flex cursor-pointer items-center gap-2 px-3 py-2 text-sm", i === active ? "bg-muted" : "")}
                  >
                    <Avatar name={m.name} size={24} src={m.avatarUrl ?? undefined} />
                    <span className="truncate font-medium text-ink">
                      <NoTranslate>{m.name}</NoTranslate>
                    </span>
                    <span className="truncate text-xs text-secondary">@{m.handle}</span>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
      )}
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-center gap-1.5 text-xs text-error">
          <Icon name="alert" size={14} />
          {error}
        </p>
      ) : searchError ? (
        <p id={`${id}-hint`} className="text-xs text-error">
          {searchError} {t("Type a @handle and press Enter to look it up.")}
        </p>
      ) : (
        <p id={`${id}-hint`} className="text-xs text-secondary" aria-live="polite">
          {loading ? t("Searching…") : (hint ?? t("Type at least 2 letters, or a @handle and press Enter."))}
        </p>
      )}
    </div>
  );
}

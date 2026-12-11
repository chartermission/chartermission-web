"use client";

import type { EventCheckInResult } from "@chartermission/contracts";
import { ApiError } from "@/lib/api/errors";

/**
 * POST /events/:id/check-in. `keepalive` lets the request finish even when the click that sent it
 * also opens the meeting link and the member leaves the page, so the Join link can open straight
 * away (inside the click, where popup blockers allow it) without waiting for the API.
 */
export async function sendCheckIn(eventId: string): Promise<EventCheckInResult> {
  const res = await fetch(`/api/v1/events/${encodeURIComponent(eventId)}/check-in`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "x-cm-csrf": "1" },
    body: "{}",
    credentials: "same-origin",
    keepalive: true,
  }).catch(() => {
    throw new ApiError(0, "NETWORK_ERROR", "You appear to be offline. Check your connection and try again.");
  });
  if (!res.ok) throw await ApiError.from(res);
  return (await res.json()) as EventCheckInResult;
}

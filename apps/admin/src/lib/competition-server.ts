import "server-only";
import type { SessionUser } from "@chartermission/contracts";
import { ApiError } from "@/lib/api/errors";
import { apiGet, requireViewer } from "@/lib/api/server";
import type { Loaded } from "@/lib/competition";
import { PERM, can } from "@/lib/permissions";

type Query = Parameters<typeof apiGet>[1];

/** The signed-in admin when they may manage the competition; null otherwise (show <NoAccess>). */
export async function competitionViewer(next: string): Promise<SessionUser | null> {
  const viewer = await requireViewer(next);
  return can(viewer, PERM.competitionManage) ? viewer : null;
}


/** A GET for a Competition page; failures become a message for <LoadError>. */
export async function loadCompetition<T>(path: string, query: Query, failure: string): Promise<Loaded<T>> {
  try {
    return { ok: true, data: await apiGet<T>(path, query) };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError ? e.message : failure };
  }
}

/** First value of a search param. */
export const firstParam = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value) || undefined;

import { Suspense } from "react";
import type { Metadata } from "next";
import type { AdminMemberPoints } from "@chartermission/contracts";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { MemberPointsView } from "@/components/competition/member-points";
import { PageHeader } from "@/components/shell/page-header";
import { SkeletonCard } from "@/components/skeletons";
import { NoAccess } from "@/components/states";
import { ApiError } from "@/lib/api/errors";
import { apiGetOrNull } from "@/lib/api/server";
import type { Loaded } from "@/lib/competition";
import { competitionViewer, firstParam } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Member points" };

async function MemberPoints({ searchParams }: Pick<PageProps<"/competition/members">, "searchParams">) {
  const member = firstParam((await searchParams).member)?.trim().replace(/^@/, "").slice(0, 64);
  if (!(await competitionViewer(`/competition/members${member ? `?member=${encodeURIComponent(member)}` : ""}`))) return <NoAccess section="the competition" />;
  let result: Loaded<AdminMemberPoints | null> | null = null;
  if (member) {
    try {
      result = { ok: true, data: await apiGetOrNull<AdminMemberPoints>(`/admin/competition/members/${encodeURIComponent(member)}`) };
    } catch (e) {
      result = { ok: false, message: e instanceof ApiError ? e.message : "This member’s points couldn’t be loaded." };
    }
  }
  return <MemberPointsView key={member ?? ""} query={member ?? null} result={result} />;
}

/** One member's points: totals, level, streak, home chapter, statuses and history; adjust or reverse points. */
export default function MemberPointsPage(props: PageProps<"/competition/members">) {
  return (
    <>
      <PageHeader title="Member points" description="Look up a member to see where their points come from. Adjustments and reversals show in their points history with your reason." />
      <CompetitionTabs active="/competition/members" />
      <Suspense fallback={<SkeletonCard lines={8} />}>
        <MemberPoints searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

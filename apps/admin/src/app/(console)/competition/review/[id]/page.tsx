import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import type { AdminPeriodDetail } from "@chartermission/contracts";
import { CompetitionTabs } from "@/components/competition/competition-tabs";
import { PeriodReview } from "@/components/competition/period-review";
import { SkeletonCard } from "@/components/skeletons";
import { EmptyState, LoadError, NoAccess } from "@/components/states";
import { ApiError } from "@/lib/api/errors";
import { apiGetOrNull } from "@/lib/api/server";
import { competitionViewer } from "@/lib/competition-server";

export const metadata: Metadata = { title: "Period review" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function NotFound() {
  return (
    <div className="rounded-card border border-line bg-card">
      <EmptyState icon="calendar" title="Period not found">
        <Link href="/competition/review" className="text-primary hover:underline">
          Back to all periods
        </Link>
      </EmptyState>
    </div>
  );
}

async function Period({ params }: Pick<PageProps<"/competition/review/[id]">, "params">) {
  const { id } = await params;
  if (!(await competitionViewer(`/competition/review/${id}`))) return <NoAccess section="the competition" />;
  if (!UUID.test(id)) return <NotFound />;
  let period: AdminPeriodDetail | null;
  try {
    period = await apiGetOrNull<AdminPeriodDetail>(`/admin/competition/periods/${id}`);
  } catch (e) {
    return <LoadError message={e instanceof ApiError ? e.message : "This period couldn’t be loaded."} />;
  }
  if (!period) return <NotFound />;
  return <PeriodReview key={period.id} initial={period} />;
}

/** One week or month: results per board, Top Voices, Chapter Cup, fair-play flags and publishing. */
export default function PeriodPage(props: PageProps<"/competition/review/[id]">) {
  return (
    <>
      <CompetitionTabs active="/competition/review" />
      <Suspense fallback={<SkeletonCard lines={10} />}>
        <Period params={props.params} />
      </Suspense>
    </>
  );
}

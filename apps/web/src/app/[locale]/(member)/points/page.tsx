import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import type { CompetitionMe, PointsHistory } from "@chartermission/contracts";
import { Icon, Panel, buttonClasses } from "@chartermission/ui";
import { LevelBar } from "@/components/competition/parts";
import { PointsHistoryView } from "@/components/competition/points-history";
import { PageHeader, PageShell } from "@/components/discover/page-shell";
import { settle } from "@/components/social/data";
import { errorMessage } from "@/components/social/error-message";
import { LoadingStatus, PanelSkeleton, SectionError } from "@/components/social/skeletons";
import { Toaster } from "@/components/social/toast";
import { apiGet, requireViewer } from "@/lib/api/server";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Points history") };
}

async function History() {
  await requireViewer("/points");
  const t = await getT();
  const [history, me] = await Promise.all([
    settle(apiGet<PointsHistory>("/competition/history", { limit: 30 })),
    apiGet<CompetitionMe>("/competition/me").catch(() => null),
  ]);
  return (
    <>
      {me && (
        <Panel className="flex flex-col gap-3 p-5">
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm text-secondary">{t("Total in {season}", { season: me.seasonName })}</span>
            <span className="text-h2 text-ink tabular-nums">{t("{count} points", { count: me.totalPoints })}</span>
          </p>
          <LevelBar level={me.level} total={me.totalPoints} />
        </Panel>
      )}
      {history.ok ? <PointsHistoryView initial={history.data} /> : <SectionError message={errorMessage(history.error)} retryHref="/points" />}
    </>
  );
}

/** Every point the member earned or lost, with its reason; reversals can be appealed once. */
export default function PointsPage() {
  return (
    <PageShell className="max-w-[760px] max-sm:px-3 max-sm:pt-4">
      <PageHeader
        title="Points history"
        description="Every point you earn, with the reason for it. Reversed points show why, and you can appeal once."
        actions={
          <Link href="/leaderboard" className={buttonClasses({ variant: "secondary", className: "max-sm:px-3" })}>
            <Icon name="trending" size={18} />
            <span className="max-sm:sr-only">Leaderboard</span>
          </Link>
        }
      />
      <Suspense
        fallback={
          <>
            <LoadingStatus label="Loading your points" />
            <PanelSkeleton className="h-[110px]" lines={2} />
            <PanelSkeleton className="h-[360px]" lines={6} />
          </>
        }
      >
        <History />
      </Suspense>
      <Toaster />
    </PageShell>
  );
}

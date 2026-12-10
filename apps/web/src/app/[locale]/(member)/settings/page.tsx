import type { Metadata } from "next";
import { Suspense } from "react";
import type { FollowView, OwnProfile, Page } from "@chartermission/contracts";
import { LoadError } from "@/components/account/load-error";
import { AccountOverview } from "@/components/settings/account-overview";
import type { HomeChapterState } from "@/components/competition/format";
import { HomeChapterSettings } from "@/components/competition/home-chapter";
import { isApiError } from "@/lib/api/errors";
import { FollowedTopics } from "@/components/settings/followed-topics";
import { SettingsHeader, SettingsPageSkeleton } from "@/components/settings/settings-card";
import { apiGet, requireViewer } from "@/lib/api/server";
import { getT } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Account settings") };
}

async function AccountSections() {
  const viewer = await requireViewer("/settings");
  const [own, homeChapter] = await Promise.all([
    apiGet<OwnProfile>("/me/profile").catch(() => null),
    // 404 when the competition isn't running: the card is left out.
    apiGet<HomeChapterState>("/me/home-chapter").then(
      (state) => state,
      (e: unknown) => (isApiError(e) && e.status === 404 ? undefined : null),
    ),
  ]);
  let topics: Page<FollowView> | null = null;
  try {
    topics = await apiGet<Page<FollowView>>("/me/follows", { type: "hashtag", limit: 50 });
  } catch {
    topics = null;
  }
  return (
    <>
      <AccountOverview
        email={viewer.email}
        emailVerified={viewer.emailVerified}
        pendingEmail={viewer.pendingEmail ?? null}
        status={viewer.status}
        handle={own?.handle ?? viewer.handle}
        handleChangeAvailableAt={own?.handleChangeAvailableAt ?? null}
        mfaEnabled={viewer.mfa.enabled}
      />
      {homeChapter !== undefined && <HomeChapterSettings initial={homeChapter} homeCountry={viewer.countryCode} />}
      {topics ? <FollowedTopics initial={topics} /> : <LoadError title="Your followed topics didn’t load" />}
    </>
  );
}

export default function AccountSettingsPage() {
  return (
    <>
      <SettingsHeader title="Account" description="Your sign-in email, account status, home chapter and the topics you follow." />
      <Suspense fallback={<SettingsPageSkeleton cards={2} rows={3} />}>
        <AccountSections />
      </Suspense>
    </>
  );
}

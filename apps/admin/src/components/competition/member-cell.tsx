"use client";

import Link from "next/link";
import type { MemberRef } from "@chartermission/contracts";
import { Avatar, Chip, Icon, VerifiedBadge, cn } from "@chartermission/ui";
import { NoTranslate } from "@/i18n/auto";
import { useT } from "@/i18n/client";
import { memberPointsHref } from "@/lib/competition";
import { webHref } from "@/lib/navigation";

/**
 * A member in competition lists: photo (with the gold frame when they hold it), name and @handle.
 * The name opens their points in the console; the arrow opens the profile on the site.
 */
export function MemberCell({ member, size = 32, handle = true, external = true }: { member: MemberRef; size?: 24 | 32 | 40; handle?: boolean; external?: boolean }) {
  const t = useT();
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar
        name={member.name}
        size={size}
        src={member.avatarUrl ?? undefined}
        tone={member.tone}
        className={cn(member.honours?.goldFrame && "ring-2 ring-warning ring-offset-1", member.honours?.goldRing && !member.honours.goldFrame && "ring-2 ring-warning/60")}
      />
      <span className="flex min-w-0 flex-col">
        <span className="flex min-w-0 items-center gap-1">
          <Link href={memberPointsHref(member.handle)} title={t("Points of {name}", { name: member.name })} className="truncate font-medium text-ink hover:underline">
            <NoTranslate>{member.name}</NoTranslate>
          </Link>
          {member.verified && <VerifiedBadge size={14} className="shrink-0" label={t("Verified")} />}
          {member.staff && (
            <Chip tone="info" className="px-1.5! py-0! text-xs!">
              Team
            </Chip>
          )}
          {external && (
            <a href={webHref(`/${member.handle}`)} target="_blank" rel="noreferrer" className="shrink-0 rounded-sm text-secondary hover:text-primary">
              <Icon name="arrow-up-right" size={14} label={t("Open {name}’s profile (opens in a new tab)", { name: member.name })} />
            </a>
          )}
        </span>
        {handle && <span className="truncate text-xs text-secondary">@{member.handle}</span>}
      </span>
    </span>
  );
}

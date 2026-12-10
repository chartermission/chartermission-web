import type { MemberHonours } from "@chartermission/contracts";
import type { Translate } from "@/i18n/translate";

/**
 * What the gold around a photo means, for its tooltip and screen readers. Plain module (no hooks)
 * so server and client components can both call it with their own `t`.
 */
export function honoursLabel(t: Translate, honours: Partial<MemberHonours> | null | undefined): string | undefined {
  if (!honours) return undefined;
  const parts: string[] = [];
  if (honours.goldFrame) parts.push(t("Member of the Month"));
  if (honours.goldRing) parts.push(t("Gold ring: Top 20 two months in a row"));
  return parts.length ? parts.join(" · ") : undefined;
}

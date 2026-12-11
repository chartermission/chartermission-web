import { cn } from "../cn";

export type AvatarSize = 24 | 32 | 40 | 56 | 96;

const sizeClasses: Record<AvatarSize, string> = {
  24: "size-6 text-xs",
  32: "size-8 text-label",
  40: "size-10 text-sm font-medium",
  56: "size-14 text-h3",
  96: "size-24 text-h1",
};

export type AvatarTone = "tint" | "primary" | "accent" | "success" | "warning" | "info";

const toneClasses: Record<AvatarTone, string> = {
  tint: "bg-primary-tint text-primary",
  primary: "bg-primary text-inverse",
  accent: "bg-accent-light text-accent-hover",
  success: "bg-success-light text-success",
  warning: "bg-warning-light text-warning",
  info: "bg-info-light text-info",
};

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** Competition honours drawn around the photo (same shape as MemberRef.honours). */
export type AvatarHonours = { goldFrame?: boolean; goldRing?: boolean };

/*
 * Gold, drawn with box-shadow so the photo keeps its size and nothing around it moves. The frame
 * (Member of the Month) is a solid band; the ring (two strong months in a row) is a thin line set
 * off from the photo by a gap in the card colour. Holding both shows the frame inside the ring.
 */
const GOLD_FRAME = "shadow-[0_0_0_2px_#d9a521,0_0_0_3px_#a87a0c]";
const GOLD_RING = "shadow-[0_0_0_2px_var(--color-card),0_0_0_3.5px_#d9a521]";
const GOLD_BOTH = "shadow-[0_0_0_2px_#d9a521,0_0_0_3px_#a87a0c,0_0_0_5px_var(--color-card),0_0_0_6.5px_#d9a521]";

/** Initials avatar (Figma Avatar, node 5:246). */
export function Avatar({
  name,
  size = 40,
  tone = "tint",
  src,
  className,
  honours,
  honoursLabel,
}: {
  name: string;
  size?: AvatarSize;
  tone?: AvatarTone;
  src?: string;
  className?: string;
  /** Gold frame and/or gold ring around the photo. */
  honours?: AvatarHonours | null;
  /** What the gold means, for the tooltip and screen readers ("Member of the Month"). */
  honoursLabel?: string;
}) {
  const frame = !!honours?.goldFrame;
  const ring = !!honours?.goldRing;
  const label = frame || ring ? (honoursLabel ?? (frame ? "Member of the Month" : "Gold ring")) : undefined;
  return (
    <span
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full whitespace-nowrap",
        sizeClasses[size],
        toneClasses[tone],
        frame && ring ? GOLD_BOTH : frame ? GOLD_FRAME : ring ? GOLD_RING : null,
        className,
      )}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <span aria-hidden="true">{initials(name)}</span>
      )}
      <span className="sr-only">{label ? `${name} (${label})` : name}</span>
    </span>
  );
}

import Link from "next/link";
import { cn } from "@chartermission/ui";

const TABS = [
  { href: "/competition", label: "Overview" },
  { href: "/competition/configurator", label: "Configurator" },
  { href: "/competition/leaderboards", label: "Leaderboards" },
  { href: "/competition/review", label: "Monthly review" },
  { href: "/competition/appeals", label: "Appeals" },
  { href: "/competition/statuses", label: "Statuses" },
  { href: "/competition/members", label: "Member points" },
] as const;

export type CompetitionTab = (typeof TABS)[number]["href"];

/** The Competition section's own pages, under the page title. Each page names itself, so no pathname is read. */
export function CompetitionTabs({ active }: { active: CompetitionTab }) {
  return (
    <nav aria-label="Competition pages" className="-mt-1">
      <ul className="flex flex-wrap gap-1.5">
        {TABS.map((tab) => {
          const on = tab.href === active;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "inline-flex items-center rounded-full border px-3 py-1.5 text-sm font-medium",
                  on ? "border-primary bg-primary text-inverse" : "border-line bg-card text-body hover:bg-muted",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

import Link from "next/link";
import { Icon, cn } from "@chartermission/ui";
import { BOARDS, PERIODS, SCOPES, leaderboardHref, type LeaderboardParams } from "./format";

/*
 * Board tabs and the period and scope switches. Every option is a link, so the choice is in the
 * address (shareable, back button works) and the server renders the board.
 */

export function BoardTabs({ current }: { current: LeaderboardParams }) {
  return (
    <nav aria-label="Boards" className="-mx-1 overflow-x-auto px-1">
      <ul className="flex min-w-max gap-6 border-b border-line max-sm:gap-4">
        {BOARDS.map((board) => {
          const selected = board.value === current.board;
          return (
            <li key={board.value}>
              <Link
                href={leaderboardHref({ ...current, board: board.value })}
                scroll={false}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "-mb-px flex items-center gap-1.5 border-b-2 pb-2 text-md font-medium whitespace-nowrap",
                  selected ? "border-primary text-primary" : "border-transparent text-secondary hover:text-ink",
                )}
              >
                <Icon name={board.icon} size={16} />
                {board.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Switch({ label, items, hrefFor, value }: { label: string; items: { value: string; label: string }[]; hrefFor: (value: string) => string; value: string }) {
  return (
    <nav aria-label={label} className="max-w-full overflow-x-auto">
      <ul className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
        {items.map((item) => (
          <li key={item.value}>
            <Link
              href={hrefFor(item.value)}
              scroll={false}
              aria-current={value === item.value ? "page" : undefined}
              className={cn(
                "block rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap",
                value === item.value ? "bg-card text-primary shadow-[0px_1px_3px_0px_rgba(0,0,0,0.06)]" : "text-secondary hover:text-ink",
              )}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function PeriodScopeSwitches({ current }: { current: LeaderboardParams }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Switch label="Period" items={PERIODS} value={current.period} hrefFor={(period) => leaderboardHref({ ...current, period: period as LeaderboardParams["period"] })} />
      <Switch label="Where" items={SCOPES} value={current.scope} hrefFor={(scope) => leaderboardHref({ ...current, scope: scope as LeaderboardParams["scope"] })} />
    </div>
  );
}

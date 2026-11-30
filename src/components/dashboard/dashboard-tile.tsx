"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus, type LucideIcon } from "lucide-react";
import type { Tone } from "@/lib/constants";
import { formatDelta } from "@/lib/utils/format";
import { cn } from "@/lib/utils";

/** Solid, colourful icon squares per tone. */
const ICON_BG: Record<Tone, string> = {
  info: "bg-blue-500",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-red-500",
  teal: "bg-teal-500",
  neutral: "bg-violet-500",
};

export interface DashboardTileProps {
  id?: string;
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  hint?: ReactNode;
  delta?: number | null;
  deltaUnit?: string;
  goodWhen?: "up" | "down";
  href?: string;
  onClick?: () => void;
  /** Smaller card without the footer, for a single row of tiles. */
  compact?: boolean;
}

/** Actionable = something needs attention (danger / warning tones); everything else is informative. */
export const isActionable = (tone?: Tone) => tone === "danger" || tone === "warning";

/** White card: coloured icon square, big number, label, and a "View details" footer. */
export function DashboardTile({ label, value, icon: Icon, tone = "info", hint, delta, deltaUnit = " pts", goodWhen = "up", href, onClick, compact }: DashboardTileProps) {
  const hasDelta = delta !== undefined && delta !== null;
  const good = hasDelta && ((goodWhen === "up" && delta! > 0) || (goodWhen === "down" && delta! < 0));
  const bad = hasDelta && ((goodWhen === "up" && delta! < 0) || (goodWhen === "down" && delta! > 0));
  const DeltaIcon = !hasDelta || delta === 0 ? Minus : delta! > 0 ? ArrowUpRight : ArrowDownRight;
  const clickable = !!(href || onClick);

  const body = (
    <div
      className={cn(
        "group flex h-full flex-col justify-between rounded-2xl bg-white text-left shadow-[0_1px_3px_rgba(30,41,90,0.08)] transition dark:bg-card",
        compact ? "p-3" : "min-h-[122px] p-4",
        clickable && "hover:-translate-y-0.5 hover:shadow-md",
      )}
    >
      <div className="flex items-start gap-3">
        <span className={cn("flex shrink-0 items-center justify-center rounded-xl text-white shadow-sm", compact ? "size-9" : "size-11", ICON_BG[tone])}>
          <Icon className={compact ? "size-[18px]" : "size-[22px]"} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-1.5">
            <span className={cn("font-bold leading-none tracking-tight tabular-nums text-slate-900 dark:text-foreground", compact ? "text-[22px]" : "text-[26px]")}>{value}</span>
            {hasDelta ? (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium",
                  good && "bg-success-soft text-success",
                  bad && "bg-danger-soft text-danger",
                  !good && !bad && "bg-muted text-muted-foreground",
                )}
              >
                <DeltaIcon className="size-3" />
                {formatDelta(delta!, deltaUnit)}
              </span>
            ) : null}
          </div>
          <div className={cn("leading-snug text-slate-600 dark:text-muted-foreground", compact ? "mt-0.5 truncate text-[12px]" : "mt-1 text-[13px]")} title={label}>{label}</div>
          {hint ? <div className="mt-0.5 truncate text-[11px] text-slate-400 dark:text-muted-foreground/80">{hint}</div> : null}
        </div>
      </div>
      {clickable && !compact ? (
        <div className="mt-3 flex items-center justify-between border-t pt-2 text-[12px] font-medium text-slate-700 dark:text-foreground">
          View details
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </div>
      ) : null}
    </div>
  );

  const ring = "block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  if (href)
    return (
      <Link href={href} className={ring} aria-label={`${label} — view details`}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cn(ring, "w-full")} aria-label={`${label} — view details`}>
        {body}
      </button>
    );
  return body;
}

function GroupHeader({ title, count, actionable, compact }: { title: string; count: number; actionable: boolean; compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-3", compact ? "mb-2" : "mb-3")}>
      <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-[13px] font-semibold shadow-sm dark:bg-card">
        <span className={cn("size-2 rounded-full", actionable ? "bg-red-500" : "bg-blue-500")} />
        {title}
        <span className={cn("rounded-full px-1.5 text-[11px]", actionable ? "bg-red-100 text-red-600" : "bg-blue-100 text-blue-600")}>{count}</span>
      </span>
      <span className="h-px flex-1 bg-gradient-to-r from-slate-300/70 to-transparent dark:from-border" />
    </div>
  );
}

/**
 * Splits tiles into "Actionable" and "Informative" groups.
 *  - layout "grid" (default): each group is a wrapping grid of full-size cards, one group under the other.
 *  - layout "row": compact cards with both groups side by side in a single row on wide screens.
 */
export function DashboardTileGroups({ tiles, label, layout = "grid" }: { tiles: (DashboardTileProps & { key: string })[]; label: string; layout?: "grid" | "row" }) {
  const actionable = tiles.filter((t) => isActionable(t.tone));
  const informative = tiles.filter((t) => !isActionable(t.tone));
  const groups = [
    { title: "Actionable", list: actionable, actionable: true },
    { title: "Informative", list: informative, actionable: false },
  ].filter((g) => g.list.length);

  if (layout === "row") {
    return (
      <section className="flex flex-col gap-4 xl:flex-row" aria-label={label}>
        {groups.map((g) => (
          <div key={g.title} className="min-w-0" style={{ flex: `${g.list.length} 1 0%` }}>
            <GroupHeader title={g.title} count={g.list.length} actionable={g.actionable} compact />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(var(--n),minmax(0,1fr))]" style={{ "--n": g.list.length } as CSSProperties}>
              {g.list.map(({ key, ...t }) => (
                <DashboardTile key={key} {...t} compact />
              ))}
            </div>
          </div>
        ))}
      </section>
    );
  }

  const grid = "grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4";
  return (
    <section className="space-y-5" aria-label={label}>
      {groups.map((g) => (
        <div key={g.title}>
          <GroupHeader title={g.title} count={g.list.length} actionable={g.actionable} />
          <div className={grid}>
            {g.list.map(({ key, ...t }) => (
              <DashboardTile key={key} {...t} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

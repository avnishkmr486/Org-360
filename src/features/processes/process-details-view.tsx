"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Ban, CalendarPlus, CheckCircle2, CircleDashed, Filter, Layers, ListPlus, Loader, Search, TimerOff, UserX } from "lucide-react";
import type { Process, ProcessKpi, TrackedItem } from "@/types";
import { DashboardTileGroups } from "@/components/dashboard/dashboard-tile";
import { EmptyState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCurrentUser, useDatabase, useLookups, useToday } from "@/hooks/use-data";
import { processAccess } from "@/lib/auth/process-access";
import { addDaysISO, formatDate } from "@/lib/utils/dates";
import { cn } from "@/lib/utils";
import { ITEM_STATUS } from "./item-inline";
import { ItemDetailSheet } from "./item-detail-sheet";

type Quick = "all" | "blocked" | "overdue" | "not_started" | "unassigned" | "in_progress" | "done" | "recent";

interface Col {
  id: string;
  header: string;
  /** Plain text used for sorting, filtering and search. */
  text: (i: TrackedItem) => string;
  sort?: (i: TrackedItem) => string | number;
  render: (i: TrackedItem) => React.ReactNode;
  className?: string;
  filterable?: boolean;
}

const EMPTY = <span className="text-muted-foreground">—</span>;
/** Short reference values (Jira / ticket IDs) render as grey chips. */
const looksLikeId = (v: string) => v.length <= 24 && !/\s/.test(v.trim()) && /\d/.test(v);
const Chip = ({ children }: { children: React.ReactNode }) => <span className="inline-block whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-muted dark:text-foreground">{children}</span>;

function kpiText(k: ProcessKpi, raw: string | undefined): string {
  if (raw === undefined || raw === "") return "";
  if (k.type === "yes_no") return raw === "yes" ? "Yes" : raw === "no" ? "No" : raw;
  if (k.type === "date") return formatDate(raw, "dd-MMM-yyyy");
  if (k.type === "percent") return `${raw}%`;
  return k.unit ? `${raw} ${k.unit}` : raw;
}

/** "Week 4 · November 2026" → two lines like the source sheet. */
function SectionCell({ value }: { value: string }) {
  if (!value) return EMPTY;
  const [a, ...rest] = value.split(/\s*[·|–-]\s*/);
  return (
    <span className="whitespace-nowrap">
      {a}
      {rest.length ? <span className="block text-[11px] text-muted-foreground">{rest.join(" · ")}</span> : null}
    </span>
  );
}

/**
 * Process Details: KPI tiles and a sheet-style grid of everything the process tracks (one row per item),
 * with column sort / filter and search. Rows open the item detail; editing happens in the Tracked items grid.
 */
export function ProcessDetailsView({ process: p, onManage }: { process: Process; onManage: () => void }) {
  const db = useDatabase();
  const L = useLookups();
  const today = useToday();
  const { role, employee } = useCurrentUser();
  const access = processAccess(db, role, employee?.id ?? null, p);
  const label = p.itemLabel || "Item";
  const lower = label.toLowerCase();
  const kpis = useMemo(() => p.kpis ?? [], [p.kpis]);
  const items = useMemo(() => p.items ?? [], [p.items]);

  const [quick, setQuick] = useState<Quick>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | null>(null);
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [openId, setOpenId] = useState<string | null>(null);

  const overdue = (i: TrackedItem) => i.status !== "done" && !!i.eta && i.eta < today;
  const weekAgo = addDaysISO(today, -7);
  const recent = (i: TrackedItem) => i.createdAt.slice(0, 10) >= weekAgo;

  /* ---------------------------------- columns ---------------------------------- */
  const columns = useMemo<Col[]>(() => {
    const dateKpis = kpis.filter((k) => k.type === "date");
    const otherKpis = kpis.filter((k) => k.type !== "date");
    const sections = items.some((i) => i.section);
    const weekly = sections && items.filter((i) => i.section).every((i) => /^week/i.test(i.section));
    const kpiCol = (k: ProcessKpi): Col => ({
      id: `kpi-${k.id}`,
      header: k.name,
      text: (i) => kpiText(k, i.values[k.id]),
      sort: (i) => (k.type === "number" || k.type === "percent" ? Number(i.values[k.id] ?? Number.NEGATIVE_INFINITY) : (i.values[k.id] ?? "")),
      render: (i) => {
        const t = kpiText(k, i.values[k.id]);
        if (!t) return EMPTY;
        return k.type === "text" && looksLikeId(t) ? <Chip>{t}</Chip> : <span className={k.type === "date" ? "whitespace-nowrap" : undefined}>{t}</span>;
      },
      filterable: k.type !== "number" && k.type !== "percent",
    });
    const cols: Col[] = [];
    if (sections) cols.push({ id: "section", header: weekly ? "Week" : "Section", text: (i) => i.section, render: (i) => <SectionCell value={i.section} />, filterable: true });
    cols.push(...dateKpis.map(kpiCol));
    cols.push({
      id: "status",
      header: `${label} status`,
      text: (i) => ITEM_STATUS[i.status].label,
      render: (i) => {
        const m = ITEM_STATUS[i.status];
        const tone = { neutral: "bg-slate-100 text-slate-600", info: "bg-blue-50 text-blue-700", danger: "bg-red-50 text-red-700", success: "bg-emerald-50 text-emerald-700" }[m.tone as "neutral" | "info" | "danger" | "success"] ?? "bg-muted";
        return <span className={cn("inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold", tone)}>{m.label}</span>;
      },
      filterable: true,
    });
    cols.push({ id: "title", header: `${label} name`, text: (i) => i.title, render: (i) => <span className="font-semibold">{i.title}</span>, className: "min-w-[180px] max-w-[260px]" });
    cols.push({ id: "details", header: `${label} description`, text: (i) => i.details, render: (i) => (i.details ? <span className="line-clamp-4">{i.details}</span> : EMPTY), className: "min-w-[200px] max-w-[300px]" });
    cols.push({ id: "owner", header: "Owner", text: (i) => (i.ownerId ? L.empName(i.ownerId) : ""), render: (i) => (i.ownerId ? L.empName(i.ownerId) : EMPTY), filterable: true });
    cols.push({ id: "note", header: "Remarks", text: (i) => i.note ?? "", render: (i) => (i.note ? <span className="line-clamp-3">{i.note}</span> : EMPTY), className: "min-w-[140px] max-w-[220px]" });
    cols.push(...otherKpis.map(kpiCol));
    if (items.some((i) => i.eta)) cols.push({ id: "eta", header: "ETA", text: (i) => (i.eta ? formatDate(i.eta, "dd-MMM-yyyy") : ""), sort: (i) => i.eta ?? "9999", render: (i) => (i.eta ? <span className={cn("whitespace-nowrap", overdue(i) && "font-medium text-danger")}>{formatDate(i.eta, "dd-MMM-yyyy")}</span> : EMPTY) });
    return cols;
  }, [kpis, items, label, L]); // eslint-disable-line react-hooks/exhaustive-deps

  const defaultSort = useMemo(() => {
    const d = kpis.find((k) => k.type === "date");
    return d ? { id: `kpi-${d.id}`, dir: -1 as const } : null;
  }, [kpis]);
  const activeSort = sort ?? defaultSort;

  /* ---------------------------------- rows ---------------------------------- */
  const scoped = useMemo(() => {
    switch (quick) {
      case "blocked":
        return items.filter((i) => i.status === "blocked");
      case "overdue":
        return items.filter(overdue);
      case "not_started":
        return items.filter((i) => i.status === "not_started");
      case "unassigned":
        return items.filter((i) => !i.ownerId);
      case "in_progress":
        return items.filter((i) => i.status === "in_progress");
      case "done":
        return items.filter((i) => i.status === "done");
      case "recent":
        return items.filter(recent);
      default:
        return items;
    }
  }, [items, quick]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = scoped.filter((i) => {
      for (const c of columns) {
        const f = filters[c.id];
        if (f?.length && !f.includes(c.text(i) || "(blank)")) return false;
      }
      return !q || columns.some((c) => c.text(i).toLowerCase().includes(q));
    });
    if (activeSort) {
      const c = columns.find((x) => x.id === activeSort.id);
      if (c) {
        const key = c.sort ?? c.text;
        out.sort((a, b) => {
          const x = key(a);
          const y = key(b);
          return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * activeSort.dir;
        });
      }
    } else out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return out;
  }, [scoped, columns, filters, search, activeSort]);

  const pick = (q: Quick) => () => setQuick((x) => (x === q ? "all" : q));
  const n = (f: (i: TrackedItem) => boolean) => items.filter(f).length;
  const activeFilters = Object.values(filters).filter((v) => v.length).length + (quick !== "all" ? 1 : 0) + (search ? 1 : 0);
  const canEdit = (id: string) => {
    const i = items.find((x) => x.id === id);
    return !!i && (access.manage || (!!employee && (i.ownerId === employee.id || i.createdById === employee.id)));
  };

  return (
    <div className="space-y-4">
      <DashboardTileGroups
        layout="row"
        label={`${label} KPIs`}
        tiles={[
          { key: "blocked", label: `Blocked ${label}s`, value: n((i) => i.status === "blocked"), icon: Ban, tone: "danger", hint: "need unblocking", onClick: pick("blocked") },
          { key: "overdue", label: "Past ETA", value: n(overdue), icon: TimerOff, tone: "danger", hint: "not done by ETA", onClick: pick("overdue") },
          { key: "not_started", label: "Not Started", value: n((i) => i.status === "not_started"), icon: CircleDashed, tone: "warning", hint: "waiting to begin", onClick: pick("not_started") },
          { key: "unassigned", label: "No Owner", value: n((i) => !i.ownerId), icon: UserX, tone: "warning", hint: "owner / presenter missing", onClick: pick("unassigned") },
          { key: "all", label: `Total ${label}s`, value: items.length, icon: Layers, tone: "info", hint: "all rows", onClick: () => setQuick("all") },
          { key: "in_progress", label: "In Progress", value: n((i) => i.status === "in_progress"), icon: Loader, tone: "teal", hint: "being worked on", onClick: pick("in_progress") },
          { key: "done", label: "Done", value: n((i) => i.status === "done"), icon: CheckCircle2, tone: "success", hint: items.length ? `${Math.round((n((i) => i.status === "done") / items.length) * 100)}% complete` : "—", onClick: pick("done") },
          { key: "recent", label: "Added This Week", value: n(recent), icon: CalendarPlus, tone: "neutral", hint: "last 7 days", onClick: pick("recent") },
        ]}
      />

      {/* The detail grid fills ~70% of the screen height and scrolls inside, with a sticky header row. */}
      <section className="flex h-[70vh] min-h-[420px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(30,41,90,0.08)] dark:bg-card">
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 px-5 pb-3 pt-4">
          <div>
            <h3 className="text-[17px] font-bold tracking-tight">{label} details</h3>
            <p className="mt-0.5 text-xs text-orange-700/80 dark:text-orange-300/80">
              One row per {lower}. {rows.length} of {items.length} shown{quick !== "all" ? ` · filtered by tile` : ""}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeFilters ? (
              <Button variant="ghost" size="sm" onClick={() => { setFilters({}); setQuick("all"); setSearch(""); }}>
                Clear filters ({activeFilters})
              </Button>
            ) : null}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search details" className="h-9 w-56 pl-8 text-sm" aria-label="Search details" />
            </div>
            <Button variant="outline" size="sm" onClick={onManage}>
              <ListPlus /> {access.manage ? `Add / edit ${lower}s` : `Open ${lower} grid`}
            </Button>
          </div>
        </header>

        {items.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center p-5">
            <EmptyState
              title={`No ${lower}s yet`}
              description={`Add the ${lower}s this process tracks — and the columns (KPIs) you want to capture for each — in the ${lower} grid.`}
              action={
                <Button size="sm" onClick={onManage}>
                  <ListPlus /> Add {lower}s
                </Button>
              }
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-[1100px] border-collapse text-left text-[13px]">
              <thead>
                <tr>
                  {columns.map((c) => {
                    const sorted = activeSort?.id === c.id ? activeSort.dir : 0;
                    const values = c.filterable ? [...new Set(scoped.map((i) => c.text(i) || "(blank)"))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
                    const sel = filters[c.id] ?? [];
                    return (
                      <th key={c.id} className="sticky top-0 z-10 whitespace-nowrap border-b bg-white px-3 py-2.5 text-[11px] dark:bg-card font-bold uppercase tracking-wide text-slate-500 dark:text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <button type="button" className={cn("uppercase hover:text-foreground", sorted && "text-foreground")} onClick={() => setSort({ id: c.id, dir: sorted === 1 ? -1 : 1 })} title="Sort">
                            {c.header}
                          </button>
                          {sorted === 1 ? <ArrowUp className="size-3" /> : sorted === -1 ? <ArrowDown className="size-3" /> : null}
                          {c.filterable ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button type="button" aria-label={`Filter ${c.header}`} className={cn("rounded p-0.5 hover:bg-muted", sel.length && "text-primary")}>
                                  <Filter className="size-3" fill={sel.length ? "currentColor" : "none"} />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
                                <DropdownMenuLabel className="text-xs">Filter {c.header}</DropdownMenuLabel>
                                {values.map((v) => (
                                  <DropdownMenuCheckboxItem
                                    key={v}
                                    checked={sel.includes(v)}
                                    onSelect={(e) => e.preventDefault()}
                                    onCheckedChange={(on) => setFilters((f) => ({ ...f, [c.id]: on ? [...(f[c.id] ?? []), v] : (f[c.id] ?? []).filter((x) => x !== v) }))}
                                  >
                                    <span className="truncate">{v}</span>
                                  </DropdownMenuCheckboxItem>
                                ))}
                                {sel.length ? (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onSelect={() => setFilters((f) => ({ ...f, [c.id]: [] }))}>Clear filter</DropdownMenuItem>
                                  </>
                                ) : null}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : null}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id} className="cursor-pointer border-b align-top transition-colors last:border-0 hover:bg-blue-50/50 dark:hover:bg-muted/40" onClick={() => setOpenId(i.id)}>
                    {columns.map((c) => (
                      <td key={c.id} className={cn("px-3 py-3 leading-snug", c.className)}>
                        {c.render(i)}
                      </td>
                    ))}
                  </tr>
                ))}
                {!rows.length ? (
                  <tr>
                    <td colSpan={columns.length} className="px-3 py-8 text-center text-sm text-muted-foreground">
                      No {lower}s match these filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ItemDetailSheet process={p} itemId={openId} label={label} canEdit={canEdit} onClose={() => setOpenId(null)} onEdit={() => { setOpenId(null); onManage(); }} />
    </div>
  );
}

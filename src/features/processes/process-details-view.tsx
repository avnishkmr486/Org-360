"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Ban, CalendarPlus, CheckCircle2, CircleDashed, Columns3, Filter, Layers, ListPlus, Loader, Loader2, Pencil, Plus, Save, Search, TimerOff, UserX, X } from "lucide-react";
import type { ISODate, Process, ProcessKpi, TrackedItem, TrackedItemStatus } from "@/types";
import { DashboardTileGroups } from "@/components/dashboard/dashboard-tile";
import { EmptyState } from "@/components/common/states";
import { ExportMenu } from "@/components/common/export-menu";
import { Combobox } from "@/components/common/filters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCurrentUser, useDatabase, useLookups, useToday } from "@/hooks/use-data";
import { processAccess } from "@/lib/auth/process-access";
import { saveItem, updateItem, type ItemPatch } from "@/lib/repositories";
import { exportToExcel } from "@/lib/export/excel";
import { exportToPdf } from "@/lib/export/pdf";
import { addDaysISO, DATE_PRESET_LABELS, formatDate, resolvePreset, type DatePreset } from "@/lib/utils/dates";
import { cn } from "@/lib/utils";
import { ITEM_STATUS } from "./item-inline";
import { ItemDetailSheet } from "./item-detail-sheet";
import { KpiForm } from "./kpi-settings";

type Quick = "all" | "blocked" | "overdue" | "not_started" | "unassigned" | "in_progress" | "done" | "recent";
type DateFilter = "all" | DatePreset;

interface Col {
  id: string;
  header: string;
  /** Plain text used for sorting, filtering, search and export. */
  text: (i: TrackedItem) => string;
  sort?: (i: TrackedItem) => string | number;
  render: (i: TrackedItem) => React.ReactNode;
  /** Editor shown in edit mode (only for rows the user may edit). */
  edit?: (i: TrackedItem) => React.ReactNode;
  className?: string;
  filterable?: boolean;
}

const EMPTY = <span className="text-muted-foreground">—</span>;
/** Short reference values (Jira / ticket IDs) render as grey chips. */
const looksLikeId = (v: string) => v.length <= 24 && !/\s/.test(v.trim()) && /\d/.test(v);
const Chip = ({ children }: { children: React.ReactNode }) => <span className="inline-block whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-muted dark:text-foreground">{children}</span>;
const cellInput = "h-8 w-full min-w-[110px] rounded-md border border-input bg-background px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring";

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

/** Raw editor for one KPI value. */
function KpiEditor({ k, value, onChange }: { k: ProcessKpi; value: string; onChange: (v: string) => void }) {
  if (k.type === "yes_no")
    return (
      <select className={cellInput} value={value} onChange={(e) => onChange(e.target.value)} aria-label={k.name}>
        <option value="">—</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </select>
    );
  return <input className={cellInput} type={k.type === "date" ? "date" : k.type === "text" ? "text" : "number"} value={value} onChange={(e) => onChange(e.target.value)} aria-label={k.name} />;
}

/**
 * Process Details — two parts:
 *  1. KPI tiles with the toolbar (date range, search, add, edit & save, export) — about 30% of the screen;
 *  2. a sheet-style grid of everything the process tracks — about 70% — with sort, filter, in-grid editing
 *     and free-flow "+ Add column".
 */
export function ProcessDetailsView({ process: p, onManage }: { process: Process; onManage: () => void }) {
  const db = useDatabase();
  const L = useLookups();
  const today = useToday();
  const { role, employee, can } = useCurrentUser();
  const access = processAccess(db, role, employee?.id ?? null, p);
  const canTarget = can("processes.configure_kpis");
  const label = p.itemLabel || "Item";
  const lower = label.toLowerCase();
  const kpis = useMemo(() => p.kpis ?? [], [p.kpis]);
  const items = useMemo(() => p.items ?? [], [p.items]);
  const people = useMemo(() => db.employees.filter((e) => e.status !== "inactive").map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}` })), [db.employees]);

  const [quick, setQuick] = useState<Quick>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ id: string; dir: 1 | -1 } | null>(null);
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [custom, setCustom] = useState<{ from: ISODate; to: ISODate }>({ from: addDaysISO(today, -29), to: today });
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, ItemPatch>>({});
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingColumn, setAddingColumn] = useState(false);

  const overdue = (i: TrackedItem) => i.status !== "done" && !!i.eta && i.eta < today;
  const weekAgo = addDaysISO(today, -7);
  const recent = (i: TrackedItem) => i.createdAt.slice(0, 10) >= weekAgo;
  const canEdit = (i: TrackedItem) => access.manage || (!!employee && (i.ownerId === employee.id || i.createdById === employee.id));

  /* ------------------------------ edit-mode drafts ------------------------------ */
  const val = <K extends keyof ItemPatch>(i: TrackedItem, key: K, stored: ItemPatch[K]): ItemPatch[K] => (drafts[i.id] && key in drafts[i.id] ? drafts[i.id][key] : stored);
  const kpiVal = (i: TrackedItem, k: ProcessKpi) => drafts[i.id]?.values?.[k.id] ?? i.values[k.id] ?? "";
  const patch = (i: TrackedItem, change: ItemPatch) =>
    setDrafts((d) => {
      const cur = d[i.id] ?? {};
      return { ...d, [i.id]: { ...cur, ...change, ...(change.values ? { values: { ...(cur.values ?? {}), ...change.values } } : {}) } };
    });
  const dirty = Object.keys(drafts).length;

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
      edit: (i) => <KpiEditor k={k} value={kpiVal(i, k)} onChange={(v) => patch(i, { values: { [k.id]: v } })} />,
      filterable: k.type !== "number" && k.type !== "percent",
    });
    const cols: Col[] = [];
    if (sections) cols.push({ id: "section", header: weekly ? "Week" : "Phase / Section", text: (i) => i.section, render: (i) => <SectionCell value={i.section} />, filterable: true });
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
      edit: (i) => (
        <select className={cellInput} value={val(i, "status", i.status)} onChange={(e) => patch(i, { status: e.target.value as TrackedItemStatus })} aria-label="Status">
          {(Object.keys(ITEM_STATUS) as TrackedItemStatus[]).map((s) => (
            <option key={s} value={s}>
              {ITEM_STATUS[s].label}
            </option>
          ))}
        </select>
      ),
      filterable: true,
    });
    cols.push({ id: "title", header: `${label} name`, text: (i) => i.title, render: (i) => <span className="font-semibold">{i.title}</span>, className: "min-w-[180px] max-w-[260px]" });
    cols.push({ id: "details", header: "Description", text: (i) => i.details, render: (i) => (i.details ? <span className="line-clamp-4">{i.details}</span> : EMPTY), className: "min-w-[200px] max-w-[300px]" });
    cols.push({
      id: "owner",
      header: "Owner",
      text: (i) => (i.ownerId ? L.empName(i.ownerId) : ""),
      render: (i) => (i.ownerId ? L.empName(i.ownerId) : <span className="text-xs font-medium text-amber-600">No owner</span>),
      edit: (i) => (
        <select className={cellInput} value={val(i, "ownerId", i.ownerId) ?? ""} onChange={(e) => patch(i, { ownerId: e.target.value || null })} aria-label="Owner">
          <option value="">— No owner —</option>
          {people.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ),
      filterable: true,
    });
    cols.push({
      id: "eta",
      header: "ETA",
      text: (i) => (i.eta ? formatDate(i.eta, "dd-MMM-yyyy") : ""),
      sort: (i) => i.eta ?? "9999",
      render: (i) => (i.eta ? <span className={cn("whitespace-nowrap", overdue(i) && "font-medium text-danger")}>{formatDate(i.eta, "dd-MMM-yyyy")}</span> : EMPTY),
      edit: (i) => <input type="date" className={cellInput} value={val(i, "eta", i.eta) ?? ""} onChange={(e) => patch(i, { eta: e.target.value || null })} aria-label="ETA" />,
    });
    cols.push({
      id: "note",
      header: "Remarks",
      text: (i) => i.note ?? "",
      render: (i) => (i.note ? <span className="line-clamp-3">{i.note}</span> : EMPTY),
      edit: (i) => <input className={cn(cellInput, "min-w-[180px]")} value={val(i, "note", i.note ?? "") ?? ""} onChange={(e) => patch(i, { note: e.target.value })} aria-label="Remarks" />,
      className: "min-w-[140px] max-w-[240px]",
    });
    cols.push(...otherKpis.map(kpiCol));
    return cols;
  }, [kpis, items, label, L, people, drafts]); // eslint-disable-line react-hooks/exhaustive-deps

  const defaultSort = useMemo(() => {
    const d = kpis.find((k) => k.type === "date");
    return d ? { id: `kpi-${d.id}`, dir: -1 as const } : null;
  }, [kpis]);
  const activeSort = sort ?? defaultSort;

  /* ---------------------------------- date range ---------------------------------- */
  const dateKpi = kpis.find((k) => k.type === "date");
  const dateOf = (i: TrackedItem) => (dateKpi && i.values[dateKpi.id]) || i.createdAt.slice(0, 10);
  const range = dateFilter === "all" ? null : dateFilter === "custom" ? custom : resolvePreset(dateFilter, today);
  const dated = useMemo(() => (range ? items.filter((i) => dateOf(i) >= range.from && dateOf(i) <= range.to) : items), [items, range?.from, range?.to, dateKpi?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------------------------- rows ---------------------------------- */
  const scoped = useMemo(() => {
    switch (quick) {
      case "blocked":
        return dated.filter((i) => i.status === "blocked");
      case "overdue":
        return dated.filter(overdue);
      case "not_started":
        return dated.filter((i) => i.status === "not_started");
      case "unassigned":
        return dated.filter((i) => !i.ownerId);
      case "in_progress":
        return dated.filter((i) => i.status === "in_progress");
      case "done":
        return dated.filter((i) => i.status === "done");
      case "recent":
        return dated.filter(recent);
      default:
        return dated;
    }
  }, [dated, quick]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const n = (f: (i: TrackedItem) => boolean) => dated.filter(f).length;
  const activeFilters = Object.values(filters).filter((v) => v.length).length + (quick !== "all" ? 1 : 0) + (search ? 1 : 0) + (dateFilter !== "all" ? 1 : 0);

  /* ---------------------------------- actions ---------------------------------- */
  const saveAll = async () => {
    if (!dirty) return toast.info("Nothing to save", { description: "Change a cell first." });
    setSaving(true);
    let ok = 0;
    const failed: string[] = [];
    for (const [id, change] of Object.entries(drafts)) {
      try {
        await updateItem(p.id, id, change);
        ok++;
      } catch (e) {
        failed.push(e instanceof Error ? e.message : String(e));
      }
    }
    setSaving(false);
    if (failed.length) {
      toast.error(`Saved ${ok}, ${failed.length} failed`, { description: failed[0] });
    } else {
      toast.success(`Saved ${ok} ${ok === 1 ? lower : `${lower}s`}`);
      setDrafts({});
      setEditing(false);
    }
  };
  const cancelEdit = () => {
    setDrafts({});
    setEditing(false);
  };

  const exportCols = columns.map((c) => ({ header: c.header, value: (i: TrackedItem) => c.text(i) }));
  const exportOpts = { organizationName: db.organization.name, title: `${p.name} — ${label} details`, subtitle: `${rows.length} ${lower}s${range ? ` · ${range.from} to ${range.to}` : ""}`, fileName: `${p.id}_${label.replace(/\W+/g, "_")}_details`, footer: db.settings.reportFooter };

  return (
    <div className="space-y-4">
      {/* 1 · KPI tiles + toolbar (~30%) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white px-3 py-2.5 shadow-[0_1px_3px_rgba(30,41,90,0.08)] dark:bg-card">
          <Select value={dateFilter} onValueChange={(v) => setDateFilter(v as DateFilter)}>
            <SelectTrigger size="sm" className="h-9 w-44" aria-label="Date range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All dates</SelectItem>
              {(Object.keys(DATE_PRESET_LABELS) as DatePreset[]).map((d) => (
                <SelectItem key={d} value={d}>
                  {DATE_PRESET_LABELS[d]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {dateFilter === "custom" ? (
            <div className="flex items-center gap-1 text-xs">
              <Input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="h-9 w-36" aria-label="From" />
              <span>to</span>
              <Input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="h-9 w-36" aria-label="To" />
            </div>
          ) : null}
          <span className="hidden text-[11px] text-muted-foreground md:inline">by {dateKpi ? dateKpi.name : "date added"}</span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${lower}s`} className="h-9 w-52 pl-8 text-sm" aria-label="Search" />
          </div>
          {activeFilters ? (
            <Button variant="ghost" size="sm" onClick={() => { setFilters({}); setQuick("all"); setSearch(""); setDateFilter("all"); }}>
              <X /> Clear ({activeFilters})
            </Button>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {access.contribute ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus /> Add {lower}
              </Button>
            ) : null}
            {editing ? (
              <>
                <Button size="sm" variant="ghost" onClick={cancelEdit} disabled={saving}>
                  Cancel
                </Button>
                <Button size="sm" onClick={saveAll} disabled={saving} className="bg-emerald-600 text-white hover:bg-emerald-700">
                  {saving ? <Loader2 className="animate-spin" /> : <Save />} Save{dirty ? ` (${dirty})` : ""}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={!items.some(canEdit)} title="Edit cells in the grid, then Save">
                <Pencil /> Edit grid
              </Button>
            )}
            <ExportMenu
              disabled={!rows.length}
              onExcel={() => exportToExcel({ ...exportOpts, columns: exportCols, rows })}
              onPdf={() => exportToPdf({ ...exportOpts, columns: exportCols, rows, orientation: "landscape" })}
            />
          </div>
        </div>

        <DashboardTileGroups
          layout="row"
          label={`${label} KPIs`}
          tiles={[
            { key: "blocked", label: `Blocked ${label}s`, value: n((i) => i.status === "blocked"), icon: Ban, tone: "danger", hint: "need unblocking", onClick: pick("blocked") },
            { key: "overdue", label: "Past ETA", value: n(overdue), icon: TimerOff, tone: "danger", hint: "not done by ETA", onClick: pick("overdue") },
            { key: "not_started", label: "Not Started", value: n((i) => i.status === "not_started"), icon: CircleDashed, tone: "warning", hint: "waiting to begin", onClick: pick("not_started") },
            { key: "unassigned", label: "No Owner", value: n((i) => !i.ownerId), icon: UserX, tone: "warning", hint: "owner missing", onClick: pick("unassigned") },
            { key: "all", label: `Total ${label}s`, value: dated.length, icon: Layers, tone: "info", hint: range ? "in date range" : "all rows", onClick: () => setQuick("all") },
            { key: "in_progress", label: "In Progress", value: n((i) => i.status === "in_progress"), icon: Loader, tone: "teal", hint: "being worked on", onClick: pick("in_progress") },
            { key: "done", label: "Done", value: n((i) => i.status === "done"), icon: CheckCircle2, tone: "success", hint: dated.length ? `${Math.round((n((i) => i.status === "done") / dated.length) * 100)}% complete` : "—", onClick: pick("done") },
            { key: "recent", label: "Added This Week", value: n(recent), icon: CalendarPlus, tone: "neutral", hint: "last 7 days", onClick: pick("recent") },
          ]}
        />
      </section>

      {/* 2 · Detail grid (~70%) — scrolls inside, sticky header row. */}
      <section className="flex h-[70vh] min-h-[420px] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(30,41,90,0.08)] dark:bg-card">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
          <div>
            <h3 className="text-[17px] font-bold tracking-tight">{label} details</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {rows.length} of {items.length} shown{quick !== "all" ? " · filtered by tile" : ""}
              {editing ? <span className="ml-2 font-medium text-emerald-700">Editing — change cells, then Save.</span> : " · click a row for its full detail"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {access.manage ? (
              <Button variant="outline" size="sm" onClick={() => setAddingColumn(true)}>
                <Columns3 /> Add column
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={onManage} title="Advanced grid: sections, bulk edit, import">
              <ListPlus /> Advanced
            </Button>
          </div>
        </header>

        {items.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col justify-center p-5">
            <EmptyState
              title={`No ${lower}s yet`}
              description={`Add the first ${lower}. Every ${lower} has a name, owner, status, ETA and remarks, plus this process's own columns.`}
              action={
                access.contribute ? (
                  <Button size="sm" onClick={() => setAdding(true)}>
                    <Plus /> Add {lower}
                  </Button>
                ) : undefined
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
                      <th key={c.id} className="sticky top-0 z-10 whitespace-nowrap border-b bg-white px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:bg-card dark:text-muted-foreground">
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
                  {access.manage ? (
                    <th className="sticky top-0 z-10 border-b bg-white px-2 py-2 dark:bg-card">
                      <Button variant="ghost" size="xs" onClick={() => setAddingColumn(true)} title="Add a column to this process" className="text-primary">
                        <Plus /> Column
                      </Button>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const rowEditable = editing && canEdit(i);
                  return (
                    <tr
                      key={i.id}
                      className={cn("border-b align-top transition-colors last:border-0", rowEditable ? (drafts[i.id] ? "bg-amber-50/60 dark:bg-warning-soft/30" : "") : "cursor-pointer hover:bg-blue-50/50 dark:hover:bg-muted/40")}
                      onClick={rowEditable ? undefined : () => setOpenId(i.id)}
                    >
                      {columns.map((c) => (
                        <td key={c.id} className={cn("px-3 py-3 leading-snug", rowEditable && c.edit ? "py-2" : "", c.className)}>
                          {rowEditable && c.edit ? c.edit(i) : c.render(i)}
                        </td>
                      ))}
                      {access.manage ? <td /> : null}
                    </tr>
                  );
                })}
                {!rows.length ? (
                  <tr>
                    <td colSpan={columns.length + 1} className="px-3 py-8 text-center text-sm text-muted-foreground">
                      No {lower}s match these filters.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ItemDetailSheet process={p} itemId={openId} label={label} canEdit={(id) => { const i = items.find((x) => x.id === id); return !!i && canEdit(i); }} onClose={() => setOpenId(null)} onEdit={() => { setOpenId(null); setEditing(true); }} />

      <AddItemDialog open={adding} onOpenChange={setAdding} process={p} label={label} people={people} defaultOwner={employee?.id ?? null} />

      <Dialog open={addingColumn} onOpenChange={setAddingColumn}>
        <DialogContent className="sm:max-w-lg">{addingColumn ? <KpiForm processId={p.id} kpi={null} allowTarget={canTarget} onDone={() => setAddingColumn(false)} /> : null}</DialogContent>
      </Dialog>
    </div>
  );
}

/* --------------------------------------- Add item --------------------------------------- */

function AddItemDialog({ open, onOpenChange, process: p, label, people, defaultOwner }: { open: boolean; onOpenChange: (o: boolean) => void; process: Process; label: string; people: { value: string; label: string }[]; defaultOwner: string | null }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">{open ? <AddItemForm process={p} label={label} people={people} defaultOwner={defaultOwner} onClose={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function AddItemForm({ process: p, label, people, defaultOwner, onClose }: { process: Process; label: string; people: { value: string; label: string }[]; defaultOwner: string | null; onClose: () => void }) {
  const kpis = p.kpis ?? [];
  const [title, setTitle] = useState("");
  const [section, setSection] = useState("");
  const [details, setDetails] = useState("");
  const [ownerId, setOwnerId] = useState<string | null>(defaultOwner);
  const [status, setStatus] = useState<TrackedItemStatus>("not_started");
  const [eta, setEta] = useState("");
  const [note, setNote] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [another, setAnother] = useState(false);
  const lower = label.toLowerCase();
  const sections = [...new Set((p.items ?? []).map((i) => i.section).filter(Boolean))];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await saveItem(p.id, { title, section: section.trim(), details: details.trim(), ownerId, eta: eta || null, status, values, note: note.trim() || undefined });
      toast.success(`${label} added`, { description: title });
      if (another) {
        setTitle("");
        setDetails("");
        setNote("");
        setValues({});
      } else onClose();
    } catch (err) {
      toast.error(`Could not add the ${lower}`, { description: err instanceof Error ? err.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const F = ({ l, children, className }: { l: string; children: React.ReactNode; className?: string }) => (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-xs">{l}</Label>
      {children}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Add {lower}</DialogTitle>
        <DialogDescription>Standard fields first, then this process&apos;s own columns.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        {F({ l: `${label} name *`, className: "sm:col-span-2", children: <Input value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus placeholder={`e.g. ${label} for checkout page`} /> })}
        {F({
          l: "Phase / Week",
          children: (
            <>
              <Input value={section} onChange={(e) => setSection(e.target.value)} list="item-sections" placeholder="e.g. Week 4 · Nov 2026" />
              <datalist id="item-sections">
                {sections.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </>
          ),
        })}
        {F({ l: "Owner", children: <Combobox value={ownerId} onChange={setOwnerId} options={people} placeholder="Who owns it?" searchPlaceholder="Search employees…" /> })}
        {F({
          l: "Status",
          children: (
            <Select value={status} onValueChange={(v) => setStatus(v as TrackedItemStatus)}>
              <SelectTrigger aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(ITEM_STATUS) as TrackedItemStatus[]).map((s) => (
                  <SelectItem key={s} value={s}>
                    {ITEM_STATUS[s].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ),
        })}
        {F({ l: "ETA", children: <Input type="date" value={eta} onChange={(e) => setEta(e.target.value)} /> })}
        {F({ l: "Description", className: "sm:col-span-2", children: <Textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} /> })}
        {F({ l: "Remarks", className: "sm:col-span-2", children: <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Latest note (optional)" /> })}
      </div>
      {kpis.length ? (
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{p.name} columns</h4>
          <div className="grid gap-4 sm:grid-cols-2">
            {kpis.map((k) => (
              <div key={k.id} className="space-y-1.5">
                <Label className="text-xs">
                  {k.name}
                  {k.target ? <span className="ml-1 text-muted-foreground">(target {k.type === "yes_no" ? (k.target === "yes" ? "Yes" : "No") : `${k.target}${k.type === "percent" ? "%" : ""}`})</span> : null}
                </Label>
                <KpiEditor k={k} value={values[k.id] ?? ""} onChange={(v) => setValues((x) => ({ ...x, [k.id]: v }))} />
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <DialogFooter className="items-center sm:justify-between">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} /> Add another after this
        </label>
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Plus />} Add {lower}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

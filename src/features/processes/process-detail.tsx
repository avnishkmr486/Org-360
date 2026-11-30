"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, LayoutGrid, Workflow, Copy, History, ListChecks, Loader2, MoreHorizontal, Pencil, Power, Send, ShieldCheck, Upload, Users } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Process } from "@/types";
import { PageHeader } from "@/components/common/page-header";
import { PriorityBadge, ProcessStatusBadge, RecordStatusBadge, TaskStatusBadge, ToneBadge } from "@/components/common/badges";
import { ComplianceBar } from "@/components/common/compliance-indicator";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { EmptyState } from "@/components/common/states";
import { PersonCell } from "@/components/common/user-avatar";
import { ChartCard } from "@/components/charts/chart-card";
import { ComplianceTrendChart, GroupComplianceColumns } from "@/components/charts/compliance-charts";
import { DataTable, type Column } from "@/components/tables/data-table";
import { Button } from "@/components/ui/button";
import { ManageTab } from "./process-workspace";
import { useCurrentUser, useDatabase, useGlobalDateRange, useLookups, useToday } from "@/hooks/use-data";
import { computeStats, filterTasks, getEffectiveStatus, getTier, groupStats } from "@/lib/calculations/compliance";
import { attachSop, cloneProcess, setProcessStatus } from "@/lib/repositories";
import { FREQUENCY_LABELS, ASSIGNMENT_LEVEL_LABELS } from "@/lib/constants";
import { formatDate, formatRange, monthBuckets } from "@/lib/utils/dates";
import { assignmentEmployees, describeAssignmentTarget } from "./helpers";
import { AppliedForTab } from "./process-applied-for";
import { LifecycleTab } from "./process-lifecycle";
import { ProcessDetailsView } from "./process-details-view";
import { cn } from "@/lib/utils";
import { ProcessTimelineTab } from "./process-timeline";
import { useUrlFilters } from "@/hooks/use-url-filters";
import type { Assignment, ComplianceTask } from "@/types";

export function ProcessDetail({ id }: { id: string }) {
  const db = useDatabase();
  const process = db.processes.find((p) => p.id === id);
  if (!process) {
    return (
      <div className="space-y-6">
        <PageHeader breadcrumbs={[{ label: "Process Management", href: "/processes" }, { label: id }]} title="Process not found" />
        <EmptyState title={`No process with ID ${id}`} description="It may have been removed or the link is incorrect." action={<Button asChild variant="outline" size="sm"><Link href="/processes">Back to Process Dashboard</Link></Button>} />
      </div>
    );
  }
  return <Detail process={process} />;
}

function Detail({ process: p }: { process: Process }) {
  const db = useDatabase();
  const L = useLookups();
  const today = useToday();
  const router = useRouter();
  const { range } = useGlobalDateRange();
  const { can, scope } = useCurrentUser();
  const { values, set } = useUrlFilters(["tab"] as const);
  const [confirm, setConfirm] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const canManage = can("processes.manage");
  const threshold = db.settings.thresholds;

  const tasks = useMemo(() => filterTasks(db, { range, processId: p.id }, scope), [db, range, p.id, scope]);
  const allTasks = useMemo(() => filterTasks(db, { range, processId: p.id }, scope, { ignoreRange: true }), [db, range, p.id, scope]);
  const stats = useMemo(() => computeStats(tasks, today), [tasks, today]);
  const trend = useMemo(
    () =>
      monthBuckets(range.to > today ? today : range.to, 6).map((b) => {
        const s = computeStats(allTasks.filter((t) => t.dueDate >= b.range.from && t.dueDate <= b.range.to), today);
        return { key: b.key, label: b.label, compliance: s.compliance, onTimeRate: s.onTimeRate, completed: s.completed, due: s.due };
      }),
    [allTasks, range.to, today],
  );
  const byDept = useMemo(() => {
    const g = groupStats(tasks, (t) => L.employees.get(t.employeeId)?.departmentId, today);
    return [...g.entries()].map(([id, s]) => ({ id, name: L.deptName(id), compliance: s.compliance, tier: getTier(s.compliance, threshold), due: s.due, overdue: s.overdue }));
  }, [tasks, L, today, threshold]);
  const overdue = useMemo(() => tasks.filter((t) => getEffectiveStatus(t, today) === "overdue").sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1)), [tasks, today]);
  const assignments = db.assignments.filter((a) => a.processId === p.id);

  const onClone = async () => {
    try {
      const c = await cloneProcess(p.id);
      toast.success("Process cloned", { description: `${c.id} created as draft.` });
      router.push(`/processes/${c.id}/edit`);
    } catch (e) {
      toast.error("Clone failed", { description: e instanceof Error ? e.message : undefined });
    }
  };

  const onSop = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) return toast.error("File too large", { description: "Max 10 MB." });
    setUploading(true);
    try {
      await attachSop(p.id, { name: f.name, size: f.size, type: f.type });
      toast.success("SOP uploaded", { description: `${f.name} · version bumped` });
    } catch (e) {
      toast.error("Upload failed", { description: e instanceof Error ? e.message : undefined });
    } finally {
      setUploading(false);
    }
  };

  const asgCols: Column<Assignment>[] = [
    { id: "id", header: "Assignment", cell: (a) => <span className="font-mono text-xs">{a.id}</span>, sortValue: (a) => a.id },
    { id: "level", header: "Level", cell: (a) => <ToneBadge tone="info">{ASSIGNMENT_LEVEL_LABELS[a.level]}</ToneBadge>, sortValue: (a) => a.level },
    { id: "target", header: "Target", cell: (a) => <span className="text-sm">{describeAssignmentTarget(db, a)}</span> },
    { id: "emp", header: "Employees", align: "right", cell: (a) => <span className="tabular-nums">{assignmentEmployees(db, a).length}</span> },
    { id: "freq", header: "Frequency", cell: (a) => FREQUENCY_LABELS[a.frequency] },
    { id: "start", header: "Start", cell: (a) => formatDate(a.startDate), sortValue: (a) => a.startDate },
    { id: "reviewer", header: "Reviewer", cell: (a) => L.empName(a.reviewerId) },
    { id: "status", header: "Status", cell: (a) => <RecordStatusBadge status={a.status} /> },
  ];

  const overdueCols: Column<ComplianceTask>[] = [
    { id: "emp", header: "Employee", cell: (t) => <PersonCell name={L.empName(t.employeeId)} sub={L.teamName(L.employees.get(t.employeeId)?.teamId)} size="xs" />, sortValue: (t) => L.empName(t.employeeId) },
    { id: "dept", header: "Department", cell: (t) => L.deptName(L.employees.get(t.employeeId)?.departmentId), sortValue: (t) => L.deptName(L.employees.get(t.employeeId)?.departmentId) },
    { id: "due", header: "Due date", cell: (t) => formatDate(t.dueDate), sortValue: (t) => t.dueDate },
    { id: "status", header: "Status", cell: (t) => <TaskStatusBadge status={getEffectiveStatus(t, today)} /> },
  ];

  // Process Details (tiles + grid) is the default; a toggle switches to the governance lifecycle. Other views open from "More".
  const SECONDARY = { manage: "Tracked items", applied: "Applied for & assignments", compliance: "Task compliance", timeline: "Timeline & audit" } as const;
  type View = keyof typeof SECONDARY;
  const view: View | "lifecycle" | "details" = values.tab && values.tab in SECONDARY ? (values.tab as View) : values.tab === "lifecycle" ? "lifecycle" : "details";

  return (
    <div className={view === "manage" ? "grid-page" : "dashboard-canvas space-y-4"}>
      <PageHeader
        breadcrumbs={[{ label: "Process Management", href: "/processes" }, { label: p.id }]}
        title={p.name}
        titleAdornment={
          <div className="flex flex-wrap items-center gap-1.5">
            <ToneBadge tone="neutral" className="font-mono">{p.id}</ToneBadge>
            <ProcessStatusBadge status={p.status} />
            <PriorityBadge priority={p.priority} />
          </div>
        }
        description={p.description}
        actions={
          <>
            {canManage ? (
              <>
                <input ref={fileRef} type="file" className="sr-only" accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.md" onChange={(e) => e.target.files?.[0] && onSop(e.target.files[0])} />
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/processes/${p.id}/edit`}>
                    <Pencil /> Edit
                  </Link>
                </Button>
              </>
            ) : null}
            {can("assignments.manage") && p.status !== "inactive" ? (
              <Button size="sm" asChild>
                <Link href={`/processes?tab=assignments&new=1&process=${p.id}`}>
                  <Send /> Assign process
                </Link>
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label="More">
                  {uploading ? <Loader2 className="animate-spin" /> : <MoreHorizontal />} More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="text-xs text-muted-foreground">Views</DropdownMenuLabel>
                {(Object.keys(SECONDARY) as View[]).map((k) => (
                  <DropdownMenuItem key={k} onSelect={() => set({ tab: k })}>
                    {k === "manage" ? <ListChecks /> : k === "applied" ? <Users /> : k === "compliance" ? <ShieldCheck /> : <History />}
                    {SECONDARY[k]}
                    {k === "applied" ? <span className="ml-auto text-xs text-muted-foreground">{assignments.length}</span> : null}
                  </DropdownMenuItem>
                ))}
                {canManage ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-xs text-muted-foreground">Actions</DropdownMenuLabel>
                    <DropdownMenuItem onSelect={() => fileRef.current?.click()}>
                      <Upload /> Upload SOP
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={onClone}>
                      <Copy /> Clone process
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setConfirm(true)} className={p.status === "inactive" ? undefined : "text-danger focus:text-danger"}>
                      <Power /> {p.status === "inactive" ? "Activate" : "Deactivate"}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {view === "details" || view === "lifecycle" ? (
        <div role="tablist" aria-label="Process view" className="inline-flex rounded-full bg-white p-1 shadow-sm dark:bg-card">
          {(
            [
              ["details", "Process Details", LayoutGrid],
              ["lifecycle", "Update Process Lifecycle", Workflow],
            ] as const
          ).map(([k, text, Icon]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={view === k}
              onClick={() => set({ tab: k === "details" ? null : "lifecycle" })}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors",
                view === k ? "bg-slate-900 text-white shadow dark:bg-primary dark:text-primary-foreground" : "text-slate-600 hover:text-slate-900 dark:text-muted-foreground dark:hover:text-foreground",
              )}
            >
              <Icon className="size-4" /> {text}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => set({ tab: null })}>
            <ArrowLeft /> Process Details
          </Button>
          <h2 className="text-sm font-semibold">{SECONDARY[view]}</h2>
        </div>
      )}

      {view === "details" ? <ProcessDetailsView process={p} onManage={() => set({ tab: "manage" })} /> : null}

      {view === "lifecycle" ? <LifecycleTab process={p} /> : null}

      {view === "manage" ? (
        <div className="data-grid-host">
          <ManageTab process={p} onOpenMeetings={() => set({ tab: "lifecycle" })} />
        </div>
      ) : null}

      {view === "applied" ? (
        <div className="space-y-4">
          <AppliedForTab process={p} />
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">Assignments ({assignments.length})</h3>
            <DataTable
              columns={asgCols}
              rows={assignments}
              getRowId={(a) => a.id}
              onRowClick={() => router.push(`/processes?tab=assignments&process=${p.id}`)}
              empty={
                <EmptyState
                  title="Not assigned yet"
                  description="Assign this process to an organization, department, team, band or individual employees."
                  action={can("assignments.manage") && p.status !== "inactive" ? <Button size="sm" asChild><Link href={`/processes?tab=assignments&new=1&process=${p.id}`}><Send /> Assign process</Link></Button> : undefined}
                />
              }
            />
          </section>
        </div>
      ) : null}

      {view === "compliance" ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="Monthly compliance trend" description={`${p.name} · last 6 months`}>
              <ComplianceTrendChart data={trend} threshold={p.complianceThreshold} showParticipation={false} />
            </ChartCard>
            <ChartCard title="Department-wise compliance" description={formatRange(range)}>
              {byDept.length ? <GroupComplianceColumns data={byDept} threshold={p.complianceThreshold} onSelect={(d) => router.push(`/compliance?process=${p.id}&department=${d.id}`)} /> : <EmptyState title="No tasks in this period" />}
            </ChartCard>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Overdue employees ({overdue.length})</h3>
              <Button variant="ghost" size="sm" asChild>
                <Link href={`/compliance?process=${p.id}&status=overdue`}>Open in tracker</Link>
              </Button>
            </div>
            <DataTable columns={overdueCols} rows={overdue} getRowId={(t) => t.id} onRowClick={(t) => router.push(`/compliance/${encodeURIComponent(t.id)}`)} dense empty={<EmptyState icon={<CheckCircle2 className="size-5" />} title="No overdue tasks" description="Everyone is on track for this process in the selected period." />} />
          </div>
          <div className="card-elevated p-4">
            <div className="mb-2 text-sm font-semibold">Status breakdown · {formatRange(range)}</div>
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
              {[
                ["Assigned", stats.totalAssigned],
                ["Completed", stats.completed],
                ["Pending", stats.pending],
                ["Awaiting review", stats.awaitingReview],
                ["Rejected", stats.rejected],
                ["Overdue", stats.overdue],
              ].map(([l, v]) => (
                <div key={l as string} className="rounded-lg bg-muted/40 px-3 py-2">
                  <div className="text-xs text-muted-foreground">{l}</div>
                  <div className="text-lg font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <ComplianceBar value={stats.compliance} className="mt-3" size="md" />
          </div>
        </div>
      ) : null}

      {view === "timeline" ? <ProcessTimelineTab process={p} /> : null}

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={p.status === "inactive" ? "Activate process?" : "Deactivate process?"}
        description={p.status === "inactive" ? "The process becomes active and assignable again." : "The process will be marked inactive. History and existing tasks are preserved; it can no longer be assigned."}
        confirmLabel={p.status === "inactive" ? "Activate" : "Deactivate"}
        destructive={p.status !== "inactive"}
        onConfirm={async () => {
          try {
            await setProcessStatus(p.id, p.status === "inactive" ? "active" : "inactive");
            toast.success(p.status === "inactive" ? "Process activated" : "Process deactivated");
          } catch (e) {
            toast.error("Update failed", { description: e instanceof Error ? e.message : undefined });
          }
        }}
      />
    </div>
  );
}


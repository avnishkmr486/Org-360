"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AlarmClock, CalendarX, CheckCircle2, Gauge, HeartPulse, Layers, ShieldAlert, Siren, TriangleAlert, UserX } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ComplianceTask, Process } from "@/types";
import { PageHeader } from "@/components/common/page-header";
import { ChartCard, AXIS_PROPS, CategoryTick, TooltipCard } from "@/components/charts/chart-card";
import { DashboardTileGroups } from "@/components/dashboard/dashboard-tile";
import { ToneBadge } from "@/components/common/badges";
import { EmptyState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCurrentUser, useDatabase, useLookups, useToday } from "@/hooks/use-data";
import { cadenceDays, currentStage, GOV_HEALTH_META, governanceScore, latestReview, lifecycle, type GovHealth } from "@/lib/calculations/process-governance";
import { daysBetween, formatDate, monthBuckets } from "@/lib/utils/dates";
import { cn } from "@/lib/utils";

const ALL = "__all";
type Focus = "all" | "critical" | "needs_attention" | "healthy" | "overdue_actions" | "overdue_reviews" | "high_risk" | "no_backup" | "complete";
const FOCUS_LABEL: Record<Focus, string> = {
  all: "All governed processes",
  critical: "Critical",
  needs_attention: "Needs attention",
  healthy: "Healthy",
  overdue_actions: "With overdue corrective actions",
  overdue_reviews: "Review overdue",
  high_risk: "With open high risks",
  no_backup: "No backup owner",
  complete: "All 7 lifecycle stages complete",
};
const HEALTH_ORDER: GovHealth[] = ["critical", "needs_attention", "healthy", "no_data"];

export function LeadershipReview() {
  const db = useDatabase();
  const L = useLookups();
  const today = useToday();
  const { scope } = useCurrentUser();
  const [dept, setDept] = useState(ALL);
  const [focus, setFocus] = useState<Focus>("all");

  const inScope = useMemo(
    () => db.processes.filter((p) => p.status !== "inactive" && (!scope.departmentIds || (p.departmentId !== null && scope.departmentIds.includes(p.departmentId)))),
    [db.processes, scope.departmentIds],
  );
  const processes = useMemo(() => inScope.filter((p) => dept === ALL || p.departmentId === dept), [inScope, dept]);

  const tasksByProcess = useMemo(() => {
    const m = new Map<string, ComplianceTask[]>();
    for (const t of db.tasks) (m.get(t.processId) ?? m.set(t.processId, []).get(t.processId)!).push(t);
    return m;
  }, [db.tasks]);

  const rows = useMemo(
    () =>
      processes.map((p) => {
        const gov = governanceScore(p, tasksByProcess.get(p.id) ?? [], today);
        const stages = lifecycle(p, gov, today);
        const openActions = (p.actions ?? []).filter((a) => a.status !== "done");
        const overdueActions = openActions.filter((a) => a.eta && a.eta < today).length;
        const openRisks = (p.risks ?? []).filter((r) => r.status !== "closed");
        const rev = latestReview(p);
        const reviewOverdue = !rev || daysBetween(rev.reviewDate, today) > cadenceDays(p.reviewCadence ?? "monthly");
        return { p, gov, stages, stage: currentStage(stages), openActions: openActions.length, overdueActions, openRisks, highRisks: openRisks.filter((r) => r.severity === "high").length, rev, reviewOverdue, complete: stages.every((s) => s.state === "done") };
      }),
    [processes, tasksByProcess, today],
  );

  const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
  const scored = rows.filter((r) => r.gov.score !== null);
  const avg = scored.length ? Math.round(scored.reduce((s, r) => s + r.gov.score!, 0) / scored.length) : null;

  const filtered = rows
    .filter((r) => {
      switch (focus) {
        case "critical":
        case "needs_attention":
        case "healthy":
          return r.gov.health === focus;
        case "overdue_actions":
          return r.overdueActions > 0;
        case "overdue_reviews":
          return r.reviewOverdue;
        case "high_risk":
          return r.highRisks > 0;
        case "no_backup":
          return !r.p.backupOwnerId;
        case "complete":
          return r.complete;
        default:
          return true;
      }
    })
    .sort((a, b) => HEALTH_ORDER.indexOf(a.gov.health) - HEALTH_ORDER.indexOf(b.gov.health) || (a.gov.score ?? 101) - (b.gov.score ?? 101));

  const pick = (f: Focus) => () => setFocus((x) => (x === f ? "all" : f));

  // Health by department.
  const byDept = useMemo(() => {
    const m = new Map<string, Record<GovHealth, number> & { name: string }>();
    for (const r of rows) {
      const name = r.p.departmentId ? L.deptName(r.p.departmentId) : "Organization-wide";
      const e = m.get(name) ?? { name, healthy: 0, needs_attention: 0, critical: 0, no_data: 0 };
      e[r.gov.health] += 1;
      m.set(name, e);
    }
    return [...m.values()].sort((a, b) => b.critical + b.needs_attention - (a.critical + a.needs_attention));
  }, [rows, L]);

  // Improvement trend: average governance score at each month end (last 6 months).
  const trend = useMemo(
    () =>
      monthBuckets(today, 6).map((b) => {
        const asOf = b.range.to > today ? today : b.range.to;
        const scores = processes.map((p) => governanceScore(p, tasksByProcess.get(p.id) ?? [], asOf)).filter((g) => g.score !== null);
        return {
          name: b.label,
          "Avg health score": scores.length ? Math.round(scores.reduce((s, g) => s + g.score!, 0) / scores.length) : null,
          "Critical / attention": scores.filter((g) => g.health !== "healthy").length,
        };
      }),
    [processes, tasksByProcess, today],
  );

  // Ownership.
  const owners = useMemo(() => {
    const m = new Map<string, { owner: string; processes: number; scoreSum: number; scored: number; noBackup: number; openActions: number; attention: number }>();
    for (const r of rows) {
      const id = r.p.ownerId;
      const e = m.get(id) ?? { owner: L.empName(id), processes: 0, scoreSum: 0, scored: 0, noBackup: 0, openActions: 0, attention: 0 };
      e.processes += 1;
      if (r.gov.score !== null) {
        e.scoreSum += r.gov.score;
        e.scored += 1;
      }
      if (!r.p.backupOwnerId) e.noBackup += 1;
      e.openActions += r.openActions;
      if (r.gov.health === "critical" || r.gov.health === "needs_attention") e.attention += 1;
      m.set(id, e);
    }
    return [...m.values()].sort((a, b) => b.attention - a.attention || b.processes - a.processes);
  }, [rows, L]);

  const topRisks = rows
    .flatMap((r) => r.openRisks.map((risk) => ({ risk, p: r.p })))
    .sort((a, b) => ["high", "medium", "low"].indexOf(a.risk.severity) - ["high", "medium", "low"].indexOf(b.risk.severity) || a.risk.createdAt.localeCompare(b.risk.createdAt))
    .slice(0, 10);

  const deptOptions = [...new Set(inScope.map((p) => p.departmentId).filter((x): x is string => !!x))].map((id) => ({ id, name: L.deptName(id) })).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="dashboard-canvas space-y-5">
      <PageHeader
        title="Leadership Review"
        description="Consolidated view of process health, risks, ownership and improvement trends — IT Process Governance Lifecycle, stage 7."
        breadcrumbs={[{ label: "Process Management", href: "/processes" }, { label: "Leadership Review" }]}
        back={false}
        actions={
          <Select value={dept} onValueChange={setDept}>
            <SelectTrigger className="h-9 w-56 bg-card text-xs" aria-label="Department">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All departments</SelectItem>
              {deptOptions.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <DashboardTileGroups
        label="Governance KPIs"
        tiles={[
          { key: "critical", label: "Critical Processes", value: count((r) => r.gov.health === "critical"), icon: Siren, tone: "danger", hint: "health score below 60", onClick: pick("critical") },
          { key: "attention", label: "Needs Attention", value: count((r) => r.gov.health === "needs_attention"), icon: TriangleAlert, tone: "warning", hint: "health score 60–79", onClick: pick("needs_attention") },
          { key: "overdue_actions", label: "Overdue Corrective Actions", value: rows.reduce((s, r) => s + r.overdueActions, 0), icon: AlarmClock, tone: "danger", hint: `${count((r) => r.overdueActions > 0)} processes`, onClick: pick("overdue_actions") },
          { key: "high_risk", label: "Open High Risks", value: rows.reduce((s, r) => s + r.highRisks, 0), icon: ShieldAlert, tone: "danger", hint: `${rows.reduce((s, r) => s + r.openRisks.length, 0)} open risks in total`, onClick: pick("high_risk") },
          { key: "overdue_reviews", label: "Reviews Overdue", value: count((r) => r.reviewOverdue), icon: CalendarX, tone: "warning", hint: "weekly / monthly cadence", onClick: pick("overdue_reviews") },
          { key: "no_backup", label: "No Backup Owner", value: count((r) => !r.p.backupOwnerId), icon: UserX, tone: "warning", hint: "single point of failure", onClick: pick("no_backup") },
          { key: "all", label: "Governed Processes", value: rows.length, icon: Layers, tone: "info", hint: "active, draft & under review", onClick: pick("all") },
          { key: "healthy", label: "Healthy Processes", value: count((r) => r.gov.health === "healthy"), icon: HeartPulse, tone: "success", hint: "health score 80+", onClick: pick("healthy") },
          { key: "avg", label: "Average Health Score", value: avg ?? "—", icon: Gauge, tone: "teal", hint: `${scored.length} scored processes` },
          { key: "complete", label: "Lifecycle Complete", value: count((r) => r.complete), icon: CheckCircle2, tone: "neutral", hint: "all 7 stages done", onClick: pick("complete") },
        ]}
      />

      {!rows.length ? (
        <EmptyState title="No processes in scope" description="Register processes under Process Management to see them here." />
      ) : (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <ChartCard title="Process health by department" description="Most at-risk departments first">
              <div style={{ height: Math.max(200, byDept.length * 34 + 40) }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byDept} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
                    <XAxis type="number" allowDecimals={false} {...AXIS_PROPS} />
                    <YAxis type="category" dataKey="name" width={150} tick={<CategoryTick />} {...AXIS_PROPS} />
                    <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.4 }} content={({ payload, label }) => (payload?.length ? <TooltipCard title={String(label)} rows={payload.map((x) => ({ label: GOV_HEALTH_META[x.dataKey as GovHealth].label, value: String(x.value), color: String(x.color) }))} /> : null)} />
                    <Legend formatter={(v) => GOV_HEALTH_META[v as GovHealth]?.label ?? v} wrapperStyle={{ fontSize: 11 }} />
                    {(["critical", "needs_attention", "healthy", "no_data"] as GovHealth[]).map((h) => (
                      <Bar key={h} dataKey={h} stackId="h" fill={GOV_HEALTH_META[h].color} barSize={16} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
            <ChartCard title="Improvement trend" description="Average governance health score at each month end (last 6 months)">
              <div style={{ height: 260 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trend} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                    <XAxis dataKey="name" {...AXIS_PROPS} />
                    <YAxis yAxisId="s" domain={[0, 100]} {...AXIS_PROPS} />
                    <YAxis yAxisId="c" orientation="right" allowDecimals={false} {...AXIS_PROPS} />
                    <Tooltip content={({ payload, label }) => (payload?.length ? <TooltipCard title={String(label)} rows={payload.map((x) => ({ label: String(x.name), value: x.value === null ? "—" : String(x.value), color: String(x.color) }))} /> : null)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line yAxisId="s" type="monotone" dataKey="Avg health score" stroke="#3b82f6" strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                    <Line yAxisId="c" type="monotone" dataKey="Critical / attention" stroke="#ef4444" strokeWidth={2} strokeDasharray="4 3" dot={{ r: 2 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          </div>

          <ChartCard
            title="Processes"
            description={`${FOCUS_LABEL[focus]} · ${filtered.length} process${filtered.length === 1 ? "" : "es"} · worst health first · click a process to open its lifecycle`}
            actions={
              focus !== "all" ? (
                <Button variant="ghost" size="sm" onClick={() => setFocus("all")}>
                  Show all
                </Button>
              ) : null
            }
            bodyClassName="overflow-x-auto"
          >
            <table className="w-full min-w-[1000px] text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  {["Process", "Department", "Owner", "Backup owner", "Health", "Current stage", "Open risks", "Corrective actions", "Last review"].map((h) => (
                    <th key={h} className="whitespace-nowrap px-2 py-1.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.p.id} className="border-t hover:bg-muted/40">
                    <td className="px-2 py-1.5">
                      <Link href={`/processes/${r.p.id}?tab=lifecycle`} className="font-medium text-primary hover:underline">
                        {r.p.name}
                      </Link>
                      <span className="block text-[11px] text-muted-foreground">{r.p.id}</span>
                    </td>
                    <td className="px-2 py-1.5">{r.p.departmentId ? L.deptName(r.p.departmentId) : "Org-wide"}</td>
                    <td className="px-2 py-1.5">{L.empName(r.p.ownerId)}</td>
                    <td className="px-2 py-1.5">{r.p.backupOwnerId ? L.empName(r.p.backupOwnerId) : <span className="text-warning">None</span>}</td>
                    <td className="px-2 py-1.5">
                      <ToneBadge tone={GOV_HEALTH_META[r.gov.health].tone}>
                        {r.gov.score ?? "—"} · {GOV_HEALTH_META[r.gov.health].label}
                      </ToneBadge>
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={cn(r.stage.state === "attention" && "text-warning")}>
                        {r.stage.index}. {r.stage.title}
                      </span>
                    </td>
                    <td className="px-2 py-1.5">{r.openRisks.length ? `${r.openRisks.length}${r.highRisks ? ` (${r.highRisks} high)` : ""}` : "—"}</td>
                    <td className="px-2 py-1.5">{r.openActions ? <span className={cn(r.overdueActions && "text-danger")}>{`${r.openActions} open${r.overdueActions ? `, ${r.overdueActions} overdue` : ""}`}</span> : "—"}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">{r.rev ? formatDate(r.rev.reviewDate) : <span className="text-muted-foreground">Never</span>}</td>
                  </tr>
                ))}
                {!filtered.length ? (
                  <tr>
                    <td colSpan={9} className="px-2 py-6 text-center text-muted-foreground">
                      No processes match.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </ChartCard>

          <div className="grid gap-4 xl:grid-cols-2">
            <ChartCard title="Ownership" description="Process owners, health of what they own and backup coverage" bodyClassName="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    {["Owner", "Processes", "Avg score", "Needing attention", "Without backup", "Open actions"].map((h) => (
                      <th key={h} className="px-2 py-1.5 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {owners.slice(0, 12).map((o) => (
                    <tr key={o.owner} className="border-t">
                      <td className="px-2 py-1.5 font-medium">{o.owner}</td>
                      <td className="px-2 py-1.5 tabular-nums">{o.processes}</td>
                      <td className="px-2 py-1.5 tabular-nums">{o.scored ? Math.round(o.scoreSum / o.scored) : "—"}</td>
                      <td className={cn("px-2 py-1.5 tabular-nums", o.attention && "text-warning")}>{o.attention}</td>
                      <td className={cn("px-2 py-1.5 tabular-nums", o.noBackup && "text-warning")}>{o.noBackup}</td>
                      <td className="px-2 py-1.5 tabular-nums">{o.openActions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ChartCard>
            <ChartCard title="Top open risks" description="Highest severity first" bodyClassName="overflow-x-auto">
              {topRisks.length ? (
                <ul className="divide-y text-sm">
                  {topRisks.map(({ risk, p }) => (
                    <RiskRow key={risk.id} p={p} title={risk.title} severity={risk.severity} owner={risk.ownerId ? L.empName(risk.ownerId) : "No owner"} since={risk.createdAt.slice(0, 10)} />
                  ))}
                </ul>
              ) : (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">No open risks logged.</p>
              )}
            </ChartCard>
          </div>
        </>
      )}
    </div>
  );
}

function RiskRow({ p, title, severity, owner, since }: { p: Process; title: string; severity: "high" | "medium" | "low"; owner: string; since: string }) {
  return (
    <li className="flex flex-wrap items-center gap-2 px-2 py-2">
      <ToneBadge tone={severity === "high" ? "danger" : severity === "medium" ? "warning" : "neutral"}>{severity}</ToneBadge>
      <span className="min-w-[160px] flex-1">
        {title}
        <Link href={`/processes/${p.id}?tab=lifecycle`} className="block text-[11px] text-primary hover:underline">
          {p.name}
        </Link>
      </span>
      <span className="text-xs text-muted-foreground">
        {owner} · since {formatDate(since)}
      </span>
    </li>
  );
}

import { AlarmClock, CalendarX2, GitBranchPlus, HeartPulse, Layers, ShieldAlert, ShieldCheck, Siren, TimerOff, TriangleAlert, Users, Wrench, type LucideIcon } from "lucide-react";
import type { HubTile } from "@/types";
import type { AnomalyKey } from "@/lib/calculations/process-anomalies";

export const DEFAULT_HUB_TILES: HubTile[] = [
  { id: "TILE-processes", label: "Processes", metric: "processes", status: null, health: null, tone: "info" },
  { id: "TILE-healthy", label: "Healthy", metric: "processes", status: null, health: "healthy", tone: "success" },
  { id: "TILE-at-risk", label: "At Risk", metric: "processes", status: null, health: "at_risk", tone: "warning" },
  { id: "TILE-critical", label: "Critical", metric: "processes", status: null, health: "critical", tone: "danger" },
  { id: "TILE-assignments", label: "Active assignments", metric: "assignments", status: "active", health: null, tone: "teal" },
  { id: "TILE-covered", label: "Employees covered", metric: "employees_covered", status: null, health: null, tone: "neutral" },
  { id: "TILE-followups", label: "Follow-ups due", metric: "followups_due", status: null, health: null, tone: "warning" },
];

/** Anomaly tiles every user can add to their own view, even when a Super Admin has not configured them. */
export const LIBRARY_TILES: HubTile[] = [
  { id: "LIB-reviews-overdue", label: "Reviews overdue", metric: "reviews_overdue", status: null, health: null, tone: "danger" },
  { id: "LIB-sla-breaches", label: "SLA breaches", metric: "sla_breaches", status: null, health: null, tone: "danger" },
  { id: "LIB-high-risks", label: "High risks open", metric: "high_risks", status: null, health: null, tone: "danger" },
  { id: "LIB-actions-overdue", label: "Actions overdue", metric: "actions_overdue", status: null, health: null, tone: "warning" },
  { id: "LIB-items-late", label: "Rows past ETA", metric: "items_late", status: null, health: null, tone: "warning" },
];

export const METRIC_LABELS: Record<HubTile["metric"], string> = {
  processes: "Number of processes",
  assignments: "Number of assignments",
  employees_covered: "Employees covered by active assignments",
  followups_due: "Process follow-ups due within 7 days",
  reviews_overdue: "Processes whose review is overdue",
  sla_breaches: "Processes that breached SLA on the last run",
  high_risks: "Processes with a high risk open",
  actions_overdue: "Processes with corrective actions overdue",
  items_late: "Processes with rows past their ETA",
};

/** Tile metric → the anomaly it counts. */
export const METRIC_ANOMALY: Partial<Record<HubTile["metric"], AnomalyKey>> = {
  reviews_overdue: "review_overdue",
  sla_breaches: "sla_breach",
  high_risks: "high_risk",
  actions_overdue: "actions_overdue",
  items_late: "items_late",
};

/** Metrics that only make sense to people who manage processes (hidden from employees, as before). */
export const MANAGER_METRICS: HubTile["metric"][] = ["assignments", "employees_covered"];

export const MAX_TILES = 8;

export function tileIcon(t: HubTile): LucideIcon {
  if (t.metric === "assignments") return GitBranchPlus;
  if (t.metric === "employees_covered") return Users;
  if (t.metric === "followups_due") return AlarmClock;
  if (t.metric === "reviews_overdue") return CalendarX2;
  if (t.metric === "sla_breaches") return TimerOff;
  if (t.metric === "high_risks") return Siren;
  if (t.metric === "actions_overdue") return Wrench;
  if (t.metric === "items_late") return TriangleAlert;
  if (t.health === "healthy") return ShieldCheck;
  if (t.health === "at_risk") return HeartPulse;
  if (t.health === "critical") return ShieldAlert;
  return Layers;
}

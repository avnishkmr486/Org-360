/**
 * IT Process Governance Lifecycle — stage status and the governance health score.
 *
 * Health score (0–100) blends four signals, each 0–100, weighted and re-normalised over the ones that have data:
 *   - KPI performance   (35%) share of KPIs meeting their target in the latest execution update
 *   - SLA compliance    (25%) share of runs within SLA (execution updates; falls back to task on-time rate)
 *   - Missed activities (20%) 100 − missed share (due-but-not-done tasks + activities reported missed)
 *   - Open risks        (20%) 100 − 35 per open high, 15 per medium, 5 per low risk
 * Bands: ≥ 80 Healthy · 60–79 Needs attention · < 60 Critical. No signal at all = "No data".
 */
import type { ComplianceTask, Frequency, ISODate, Process, ProcessExecutionUpdate, ProcessKpi, ProcessRisk, ReviewCadence } from "@/types";
import { computeStats } from "./compliance";
import { addDaysISO, daysBetween } from "@/lib/utils/dates";

export type GovHealth = "healthy" | "needs_attention" | "critical" | "no_data";

export const GOV_HEALTH_META: Record<GovHealth, { label: string; tone: "success" | "warning" | "danger" | "neutral"; color: string }> = {
  healthy: { label: "Healthy", tone: "success", color: "#10b981" },
  needs_attention: { label: "Needs attention", tone: "warning", color: "#f59e0b" },
  critical: { label: "Critical", tone: "danger", color: "#ef4444" },
  no_data: { label: "No data", tone: "neutral", color: "#94a3b8" },
};

export interface ScoreComponent {
  key: "kpi" | "sla" | "missed" | "risk";
  label: string;
  weight: number;
  score: number | null;
  detail: string;
}

export interface GovernanceScore {
  score: number | null;
  health: GovHealth;
  components: ScoreComponent[];
  openRisks: { high: number; medium: number; low: number };
}

export const WINDOW_DAYS = 90;

export const healthFromScore = (score: number | null): GovHealth => (score === null ? "no_data" : score >= 80 ? "healthy" : score >= 60 ? "needs_attention" : "critical");

/** Days in one execution period for a frequency (used to decide if an execution update is current). */
export function periodDays(f: Frequency, customIntervalDays: number | null): number {
  switch (f) {
    case "daily":
      return 1;
    case "weekly":
      return 7;
    case "monthly":
      return 31;
    case "quarterly":
      return 92;
    case "annually":
      return 366;
    case "custom":
      return Math.max(1, customIntervalDays ?? 30);
    default:
      return 31;
  }
}

export const cadenceDays = (c: ReviewCadence) => (c === "weekly" ? 7 : 31);

/** Does a typed KPI value meet its target? null when it can't be judged. */
export function kpiMet(kpi: ProcessKpi, value: string | undefined): boolean | null {
  if (value === undefined || value === "" || !kpi.target) return null;
  if (kpi.type === "yes_no") return value.toLowerCase() === kpi.target.toLowerCase();
  if (kpi.type === "number" || kpi.type === "percent") {
    const v = parseFloat(value);
    const t = parseFloat(kpi.target);
    if (!Number.isFinite(v) || !Number.isFinite(t)) return null;
    return v >= t;
  }
  return value.trim().toLowerCase() === kpi.target.trim().toLowerCase();
}

const sortedUpdates = (p: Process) => [...(p.executionUpdates ?? [])].sort((a, b) => (a.periodDate < b.periodDate ? 1 : a.periodDate > b.periodDate ? -1 : b.at.localeCompare(a.at)));
export const latestUpdate = (p: Process, asOf?: ISODate): ProcessExecutionUpdate | undefined => sortedUpdates(p).find((u) => !asOf || u.periodDate <= asOf);
export const latestReview = (p: Process) => [...(p.reviews ?? [])].sort((a, b) => b.reviewDate.localeCompare(a.reviewDate) || b.at.localeCompare(a.at))[0];

const openAt = (r: ProcessRisk, asOf: ISODate) => r.createdAt.slice(0, 10) <= asOf && (r.status !== "closed" || (r.closedAt !== null && r.closedAt.slice(0, 10) > asOf));

/**
 * Governance score as of a date. `tasks` may be all tasks (they are filtered to this process and the window).
 */
export function governanceScore(p: Process, tasks: readonly ComplianceTask[], asOf: ISODate): GovernanceScore {
  const from = addDaysISO(asOf, -WINDOW_DAYS);
  const procTasks = tasks.filter((t) => t.processId === p.id && t.dueDate >= from && t.dueDate <= asOf);
  const stats = computeStats(procTasks, asOf);
  const updates = (p.executionUpdates ?? []).filter((u) => u.periodDate >= from && u.periodDate <= asOf);
  const kpis = p.kpis ?? [];

  // KPI performance — latest update in window.
  const last = latestUpdate({ ...p, executionUpdates: updates });
  let kpiScore: number | null = null;
  let kpiDetail = kpis.length ? "No KPI values reported yet" : "No KPIs defined";
  if (last && kpis.length) {
    const judged = kpis.map((k) => kpiMet(k, last.kpiValues[k.id])).filter((x): x is boolean => x !== null);
    if (judged.length) {
      const met = judged.filter(Boolean).length;
      kpiScore = (met / judged.length) * 100;
      kpiDetail = `${met} of ${judged.length} KPI${judged.length === 1 ? "" : "s"} on target`;
    }
  }

  // SLA compliance.
  const slaJudged = updates.filter((u) => u.slaMet !== null);
  let slaScore: number | null = null;
  let slaDetail = "No SLA data";
  if (slaJudged.length) {
    const met = slaJudged.filter((u) => u.slaMet).length;
    slaScore = (met / slaJudged.length) * 100;
    slaDetail = `${met} of ${slaJudged.length} run${slaJudged.length === 1 ? "" : "s"} within SLA`;
  } else if (stats.onTimeRate !== null) {
    slaScore = stats.onTimeRate;
    slaDetail = `${stats.onTimeRate.toFixed(0)}% of tasks completed on time`;
  }

  // Missed activities.
  const missedTasks = Math.max(0, stats.due - stats.completedDue);
  const reportedMissed = updates.reduce((s, u) => s + (u.missedActivities || 0), 0);
  const expected = stats.due + updates.length * Math.max(1, p.steps.length);
  let missedScore: number | null = null;
  let missedDetail = "No activity data";
  if (expected > 0) {
    const missed = missedTasks + reportedMissed;
    missedScore = Math.max(0, 100 - (missed / expected) * 100);
    missedDetail = missed ? `${missed} missed (${missedTasks} task${missedTasks === 1 ? "" : "s"}, ${reportedMissed} reported)` : "Nothing missed";
  }

  // Open risks (always scorable: no risks = 100).
  const open = (p.risks ?? []).filter((r) => openAt(r, asOf));
  const openRisks = { high: open.filter((r) => r.severity === "high").length, medium: open.filter((r) => r.severity === "medium").length, low: open.filter((r) => r.severity === "low").length };
  const riskScore = Math.max(0, 100 - openRisks.high * 35 - openRisks.medium * 15 - openRisks.low * 5);
  const riskDetail = open.length ? `${open.length} open (${openRisks.high} high, ${openRisks.medium} medium, ${openRisks.low} low)` : "No open risks";

  const components: ScoreComponent[] = [
    { key: "kpi", label: "KPI performance", weight: 35, score: kpiScore, detail: kpiDetail },
    { key: "sla", label: "SLA compliance", weight: 25, score: slaScore, detail: slaDetail },
    { key: "missed", label: "Missed activities", weight: 20, score: missedScore, detail: missedDetail },
    { key: "risk", label: "Open risks", weight: 20, score: riskScore, detail: riskDetail },
  ];
  // Risk alone is not enough to call a process healthy: need at least one performance signal.
  const perf = components.filter((c) => c.key !== "risk" && c.score !== null);
  if (!perf.length) return { score: null, health: "no_data", components, openRisks };
  const scored = components.filter((c) => c.score !== null);
  const w = scored.reduce((s, c) => s + c.weight, 0);
  const score = Math.round(scored.reduce((s, c) => s + c.score! * c.weight, 0) / w);
  return { score, health: healthFromScore(score), components, openRisks };
}

/* ---------------------------------- Lifecycle stages ---------------------------------- */

export type StageKey = "registration" | "definition" | "execution" | "monitoring" | "review" | "corrective" | "leadership";
export type StageState = "done" | "in_progress" | "attention" | "pending";

export interface StageCheck {
  label: string;
  ok: boolean;
}

export interface StageResult {
  key: StageKey;
  index: number;
  title: string;
  summary: string;
  state: StageState;
  checks: StageCheck[];
  note: string;
}

export const STAGES: { key: StageKey; title: string; summary: string }[] = [
  { key: "registration", title: "Process Registration", summary: "Objectives, frequency, owner, backup owner and expected outcome." },
  { key: "definition", title: "Process Definition", summary: "SOP, activities, checkpoints, SLA, KPIs and compliance requirements." },
  { key: "execution", title: "Process Execution", summary: "Owner executes and updates status, metrics and evidence." },
  { key: "monitoring", title: "Performance Monitoring", summary: "Health from KPI performance, SLA, missed activities and open risks." },
  { key: "review", title: "Review & Assessment", summary: "Department head reviews performance weekly or monthly." },
  { key: "corrective", title: "Corrective Action", summary: "Action plan, responsible person and target date for processes needing attention." },
  { key: "leadership", title: "Leadership Review", summary: "Consolidated view of health, risks, ownership and trends." },
];

const fromChecks = (checks: StageCheck[]): StageState => (checks.every((c) => c.ok) ? "done" : checks.some((c) => c.ok) ? "in_progress" : "pending");

export function lifecycle(p: Process, gov: GovernanceScore, today: ISODate): StageResult[] {
  const out: StageResult[] = [];
  const push = (key: StageKey, state: StageState, checks: StageCheck[], note: string) => {
    const i = STAGES.findIndex((s) => s.key === key);
    out.push({ key, index: i + 1, title: STAGES[i].title, summary: STAGES[i].summary, state, checks, note });
  };

  // 1. Registration
  const reg: StageCheck[] = [
    { label: "Department", ok: !!p.departmentId },
    { label: "Objective", ok: !!p.objective?.trim() },
    { label: "Frequency", ok: !!p.frequency },
    { label: "Owner", ok: !!p.ownerId },
    { label: "Backup owner", ok: !!p.backupOwnerId && p.backupOwnerId !== p.ownerId },
    { label: "Expected outcome", ok: !!p.expectedOutcome?.trim() },
  ];
  push("registration", fromChecks(reg), reg, reg.every((c) => c.ok) ? "Registered." : `Missing: ${reg.filter((c) => !c.ok).map((c) => c.label.toLowerCase()).join(", ")}.`);

  // 2. Definition
  const def: StageCheck[] = [
    { label: "SOP", ok: !!p.sopAttachment || p.steps.length > 0 },
    { label: "Activities", ok: p.steps.length > 0 },
    { label: "Checkpoints", ok: (p.checkpoints ?? []).length > 0 },
    { label: "SLA", ok: !!p.slaDays },
    { label: "KPIs", ok: (p.kpis ?? []).length > 0 },
    { label: "Compliance requirements", ok: (p.complianceRequirements ?? []).length > 0 },
  ];
  push("definition", fromChecks(def), def, def.every((c) => c.ok) ? "Fully defined." : `Missing: ${def.filter((c) => !c.ok).map((c) => c.label.toLowerCase()).join(", ")}.`);

  // 3. Execution — an update within the current period (+ grace of half a period).
  const last = latestUpdate(p, today);
  const span = periodDays(p.frequency, p.customIntervalDays);
  const age = last ? daysBetween(last.periodDate, today) : null;
  const current = age !== null && age <= span + Math.ceil(span / 2);
  const exe: StageCheck[] = [
    { label: "Update for current period", ok: current },
    { label: "Metrics reported", ok: !!last && Object.values(last.kpiValues).some((v) => v !== "") },
    { label: "Evidence attached", ok: !!last && last.evidence.length > 0 },
  ];
  const exeState: StageState = p.status !== "active" ? "pending" : !last ? "pending" : !current || last.status === "blocked" ? "attention" : fromChecks(exe);
  push("execution", exeState, exe, !last ? "No execution update logged yet." : `Last update ${age === 0 ? "today" : `${age} day${age === 1 ? "" : "s"} ago`} · ${last.status.replace("_", " ")}.`);

  // 4. Monitoring
  const mon: StageCheck[] = gov.components.map((c) => ({ label: c.label, ok: c.score !== null && c.score >= 80 }));
  const monState: StageState = gov.health === "no_data" ? "pending" : gov.health === "healthy" ? "done" : "attention";
  push("monitoring", monState, mon, gov.score === null ? "Not enough data to score yet." : `Health score ${gov.score} · ${GOV_HEALTH_META[gov.health].label}.`);

  // 5. Review
  const cadence = p.reviewCadence ?? "monthly";
  const rev = latestReview(p);
  const revAge = rev ? daysBetween(rev.reviewDate, today) : null;
  const revCurrent = revAge !== null && revAge <= cadenceDays(cadence);
  const revChecks: StageCheck[] = [
    { label: `Reviewed this ${cadence === "weekly" ? "week" : "month"}`, ok: revCurrent },
    { label: "Assessment recorded", ok: !!rev },
  ];
  push("review", !rev ? "pending" : revCurrent ? "done" : "attention", revChecks, !rev ? `No ${cadence} review yet.` : `Last review ${revAge === 0 ? "today" : `${revAge} days ago`} · ${rev.assessment.replace("_", " ")}.`);

  // 6. Corrective action — needed when health or the latest review says so.
  const needs = gov.health === "needs_attention" || gov.health === "critical" || (!!rev && rev.actionRequired);
  const open = (p.actions ?? []).filter((a) => a.status !== "done");
  const overdue = open.filter((a) => a.eta && a.eta < today);
  const incomplete = open.filter((a) => !a.ownerId || !a.eta);
  const ca: StageCheck[] = [
    { label: "Action plan in place", ok: !needs || open.length > 0 },
    { label: "Responsible person & target date set", ok: incomplete.length === 0 },
    { label: "No overdue actions", ok: overdue.length === 0 },
  ];
  const caState: StageState = !needs && open.length === 0 ? "done" : ca.every((c) => c.ok) ? "in_progress" : "attention";
  push("corrective", caState, ca, !needs && !open.length ? "No corrective action needed." : `${open.length} open action${open.length === 1 ? "" : "s"}${overdue.length ? `, ${overdue.length} overdue` : ""}.`);

  // 7. Leadership — the process is visible in the consolidated view once it is registered and scored.
  const lead: StageCheck[] = [
    { label: "Registered", ok: out[0].state === "done" },
    { label: "Health scored", ok: gov.score !== null },
    { label: "Reviewed", ok: !!rev },
  ];
  push("leadership", fromChecks(lead), lead, "Included in the Leadership Review.");
  return out;
}

/** The first stage that is not done — where the process "is" in its lifecycle. */
export function currentStage(stages: StageResult[]): StageResult {
  return stages.find((s) => s.state !== "done") ?? stages[stages.length - 1];
}

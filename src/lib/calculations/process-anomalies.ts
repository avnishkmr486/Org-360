/**
 * Anomalies a leader should notice on a process — derived only from data already saved on the process.
 */
import type { ComplianceTask, ISODate, Process } from "@/types";
import { addDaysISO } from "@/lib/utils/dates";
import { cadenceDays, currentStage, governanceScore, latestReview, latestUpdate, lifecycle, type GovernanceScore, type StageResult } from "./process-governance";

export type AnomalyKey = "critical" | "review_overdue" | "sla_breach" | "high_risk" | "actions_overdue" | "items_late";

export const ANOMALY_META: Record<AnomalyKey, { label: string; short: string }> = {
  critical: { label: "Critical health", short: "Critical" },
  review_overdue: { label: "Review overdue", short: "Review overdue" },
  sla_breach: { label: "SLA breached (last run)", short: "SLA breach" },
  high_risk: { label: "High risk open", short: "High risk" },
  actions_overdue: { label: "Corrective actions overdue", short: "Actions overdue" },
  items_late: { label: "Rows past ETA", short: "Past ETA" },
};

export interface ProcessSignals {
  gov: GovernanceScore;
  stage: StageResult;
  anomalies: AnomalyKey[];
  actionsOverdue: number;
  itemsLate: number;
  /** Next review due date (null when the process is not active). */
  reviewDue: ISODate | null;
}

export function processSignals(p: Process, tasks: readonly ComplianceTask[], today: ISODate): ProcessSignals {
  const gov = governanceScore(p, tasks, today);
  const stage = currentStage(lifecycle(p, gov, today));
  const active = p.status === "active";
  const last = latestReview(p);
  const cadence = cadenceDays(p.reviewCadence ?? "monthly");
  const reviewDue = active ? addDaysISO(last?.reviewDate ?? p.effectiveDate, cadence) : null;
  const actionsOverdue = (p.actions ?? []).filter((a) => a.status !== "done" && !!a.eta && a.eta < today).length;
  const itemsLate = (p.items ?? []).filter((i) => i.status !== "done" && !!i.eta && i.eta < today).length;

  const anomalies: AnomalyKey[] = [];
  if (gov.health === "critical") anomalies.push("critical");
  if (reviewDue && reviewDue < today) anomalies.push("review_overdue");
  if (latestUpdate(p, today)?.slaMet === false) anomalies.push("sla_breach");
  if (gov.openRisks.high > 0) anomalies.push("high_risk");
  if (actionsOverdue) anomalies.push("actions_overdue");
  if (itemsLate) anomalies.push("items_late");
  return { gov, stage, anomalies, actionsOverdue, itemsLate, reviewDue };
}

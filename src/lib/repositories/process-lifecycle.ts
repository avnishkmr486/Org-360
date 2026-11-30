/**
 * IT Process Governance Lifecycle — registration/definition details, execution updates, risks and reviews.
 * Like day-to-day tracking, these edits do not create a new process version; each is recorded in the audit log.
 * Every field written here is optional on Process, so data saved by older builds keeps working unchanged.
 */
import type { ComplianceRequirement, ExecutionStatus, ISODate, Process, ProcessCheckpoint, ProcessExecutionUpdate, ProcessReview, ProcessRisk, ReviewAssessment, ReviewCadence, RiskLevel, RiskStatus } from "@/types";
import { processAccess } from "@/lib/auth/process-access";
import { uid } from "@/lib/utils/random";
import { auditEntry, currentActor, getDb, latency, nowIso, replaceById, RepositoryError, write } from "./core";

const NO_ACCESS = "You don't have permission to do this on this process.";
const REVIEWER_ROLES = ["super_admin", "senior_management", "department_head", "administrator"];

function context(processId: string) {
  const db = getDb();
  const p = db.processes.find((x) => x.id === processId);
  if (!p) throw new RepositoryError("Process not found.");
  const actor = currentActor(db);
  return { p, actor, access: processAccess(db, actor.role, actor.employeeId, p) };
}

function mutate(processId: string, action: string, description: string, change: (p: Process) => Partial<Process>) {
  write((d) => {
    const processes = replaceById(d.processes, processId, (p) => ({ ...p, ...change(p), updatedAt: nowIso() }));
    const name = d.processes.find((p) => p.id === processId)?.name ?? processId;
    return { patch: { processes }, audit: [auditEntry(d, "Processes", action, processId, name, description)] };
  });
}

/** Can the current user review this process (department heads, leadership, or its named reviewer)? */
export function canReviewProcess(p: Process): boolean {
  const db = getDb();
  const actor = currentActor(db);
  return REVIEWER_ROLES.includes(actor.role) || (!!actor.employeeId && p.reviewerId === actor.employeeId);
}

/* ------------------------------ 1–2. Registration & definition ------------------------------ */

export interface GovernanceDetailsInput {
  objective?: string;
  backupOwnerId?: string | null;
  expectedOutcome?: string;
  slaDays?: number | null;
  reviewCadence?: ReviewCadence;
  checkpoints?: ProcessCheckpoint[];
  complianceRequirements?: ComplianceRequirement[];
}

export async function saveGovernanceDetails(processId: string, input: GovernanceDetailsInput): Promise<void> {
  await latency(200);
  const { p, access } = context(processId);
  if (!access.manage) throw new RepositoryError(NO_ACCESS);
  if (input.objective !== undefined && input.objective.trim().length < 5) throw new RepositoryError("State the objective (at least 5 characters).");
  if (input.backupOwnerId && input.backupOwnerId === p.ownerId) throw new RepositoryError("The backup owner must be someone other than the owner.");
  if (input.slaDays !== undefined && input.slaDays !== null && (!Number.isFinite(input.slaDays) || input.slaDays < 0)) throw new RepositoryError("SLA must be a positive number of days.");
  const clean = <T extends { title: string }>(list?: T[]) => list?.map((x) => ({ ...x, title: x.title.trim() })).filter((x) => x.title);
  const patch: Partial<Process> = {
    ...(input.objective !== undefined ? { objective: input.objective.trim() } : {}),
    ...(input.backupOwnerId !== undefined ? { backupOwnerId: input.backupOwnerId } : {}),
    ...(input.expectedOutcome !== undefined ? { expectedOutcome: input.expectedOutcome.trim() } : {}),
    ...(input.slaDays !== undefined ? { slaDays: input.slaDays } : {}),
    ...(input.reviewCadence !== undefined ? { reviewCadence: input.reviewCadence } : {}),
    ...(input.checkpoints !== undefined ? { checkpoints: clean(input.checkpoints) } : {}),
    ...(input.complianceRequirements !== undefined ? { complianceRequirements: clean(input.complianceRequirements) } : {}),
  };
  mutate(processId, "Governance Updated", `Governance details updated (${Object.keys(patch).join(", ") || "no changes"}).`, () => patch);
}

/* ----------------------------------- 3. Execution updates ----------------------------------- */

export interface ExecutionUpdateInput {
  periodDate: ISODate;
  status: ExecutionStatus;
  kpiValues: Record<string, string>;
  slaMet: boolean | null;
  missedActivities: number;
  checkpointsPassed: string[];
  notes: string;
  evidence: { name: string; url: string }[];
}

export async function addExecutionUpdate(processId: string, input: ExecutionUpdateInput): Promise<void> {
  await latency(200);
  const { actor, access } = context(processId);
  if (!access.manage) throw new RepositoryError("Only the process owner, backup owner or responsible person can log execution updates.");
  if (!input.periodDate) throw new RepositoryError("Pick the period this update covers.");
  if (!Number.isFinite(input.missedActivities) || input.missedActivities < 0) throw new RepositoryError("Missed activities must be 0 or more.");
  const update: ProcessExecutionUpdate = {
    id: uid("EXU"),
    periodDate: input.periodDate,
    status: input.status,
    kpiValues: Object.fromEntries(Object.entries(input.kpiValues).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v !== "")),
    slaMet: input.slaMet,
    missedActivities: Math.round(input.missedActivities),
    checkpointsPassed: input.checkpointsPassed,
    notes: input.notes.trim(),
    evidence: input.evidence.filter((e) => e.name.trim() || e.url.trim()).map((e) => ({ id: uid("EVD"), name: e.name.trim() || e.url.trim(), url: e.url.trim() })),
    byId: actor.employeeId,
    by: actor.name,
    at: nowIso(),
  };
  mutate(processId, "Execution Updated", `Execution update for ${input.periodDate}: ${input.status.replace("_", " ")}.`, (x) => ({ executionUpdates: [...(x.executionUpdates ?? []), update] }));
}

export async function removeExecutionUpdate(processId: string, updateId: string): Promise<void> {
  await latency(150);
  const { access } = context(processId);
  if (!access.manage) throw new RepositoryError(NO_ACCESS);
  mutate(processId, "Execution Update Removed", `Execution update removed.`, (x) => ({ executionUpdates: (x.executionUpdates ?? []).filter((u) => u.id !== updateId) }));
}

/* ------------------------------------------ Risks ------------------------------------------ */

export interface RiskInput {
  id?: string;
  title: string;
  severity: RiskLevel;
  status: RiskStatus;
  ownerId: string | null;
  mitigation: string;
}

export async function saveRisk(processId: string, input: RiskInput): Promise<void> {
  await latency(150);
  const { access } = context(processId);
  if (!access.contribute) throw new RepositoryError(NO_ACCESS);
  const title = input.title.trim();
  if (!title) throw new RepositoryError("Describe the risk.");
  const ts = nowIso();
  if (input.id) {
    mutate(processId, "Risk Updated", `Risk "${title}" updated (${input.status}).`, (x) => ({
      risks: (x.risks ?? []).map((r) => (r.id === input.id ? { ...r, title, severity: input.severity, status: input.status, ownerId: input.ownerId, mitigation: input.mitigation.trim(), closedAt: input.status === "closed" ? (r.closedAt ?? ts) : null } : r)),
    }));
    return;
  }
  const risk: ProcessRisk = { id: uid("RSK"), title, severity: input.severity, status: input.status, ownerId: input.ownerId, mitigation: input.mitigation.trim(), createdAt: ts, closedAt: input.status === "closed" ? ts : null };
  mutate(processId, "Risk Added", `Risk "${title}" (${input.severity}) added.`, (x) => ({ risks: [...(x.risks ?? []), risk] }));
}

export async function removeRisk(processId: string, riskId: string): Promise<void> {
  await latency(150);
  const { access } = context(processId);
  if (!access.manage) throw new RepositoryError(NO_ACCESS);
  mutate(processId, "Risk Removed", `Risk removed.`, (x) => ({ risks: (x.risks ?? []).filter((r) => r.id !== riskId) }));
}

/* ------------------------------------- 5–6. Reviews ------------------------------------- */

export interface ReviewInput {
  cadence: ReviewCadence;
  reviewDate: ISODate;
  assessment: ReviewAssessment;
  scoreSnapshot: number | null;
  comments: string;
  actionRequired: boolean;
  /** Optional corrective action raised with the review. */
  action?: { title: string; notes: string; ownerId: string | null; eta: ISODate | null } | null;
}

export async function addReview(processId: string, input: ReviewInput): Promise<void> {
  await latency(200);
  const { p, actor } = context(processId);
  if (!canReviewProcess(p)) throw new RepositoryError("Only department heads, leadership or the process reviewer can record reviews.");
  if (!input.reviewDate) throw new RepositoryError("Pick the review date.");
  if (input.action && (!input.action.title.trim() || !input.action.ownerId || !input.action.eta)) throw new RepositoryError("A corrective action needs a description, a responsible person and a target date.");
  const ts = nowIso();
  const review: ProcessReview = {
    id: uid("REV"),
    cadence: input.cadence,
    reviewDate: input.reviewDate,
    assessment: input.assessment,
    scoreSnapshot: input.scoreSnapshot,
    comments: input.comments.trim(),
    actionRequired: input.actionRequired,
    reviewerId: actor.employeeId,
    reviewer: actor.name,
    at: ts,
  };
  const action = input.action
    ? { id: uid("ACT"), title: input.action.title.trim(), notes: input.action.notes.trim(), ownerId: input.action.ownerId, eta: input.action.eta, status: "open" as const, createdBy: actor.name, createdAt: ts, completedAt: null, reviewId: review.id }
    : null;
  mutate(processId, "Process Reviewed", `${input.cadence === "weekly" ? "Weekly" : "Monthly"} review: ${input.assessment.replace("_", " ")}${action ? `; corrective action "${action.title}" raised` : ""}.`, (x) => ({
    reviews: [...(x.reviews ?? []), review],
    lastReviewedOn: input.reviewDate,
    ...(action ? { actions: [...(x.actions ?? []), action] } : {}),
  }));
}


/* ------------------------------------- 7. Leadership remarks ------------------------------------- */

export async function addLeadershipNote(processId: string, text: string): Promise<void> {
  await latency(150);
  const { p, actor } = context(processId);
  if (!canReviewProcess(p)) throw new RepositoryError("Only leadership, department heads or the process reviewer can add leadership remarks.");
  const t = text.trim();
  if (!t) throw new RepositoryError("Write a remark first.");
  const note = { id: uid("LDN"), text: t, byId: actor.employeeId, by: actor.name, at: nowIso() };
  mutate(processId, "Leadership Remark", `Leadership remark added.`, (x) => ({ leadershipNotes: [...(x.leadershipNotes ?? []), note] }));
}

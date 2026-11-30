"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, Check, Circle, ClipboardCheck, ExternalLink, HeartPulse, Loader2, Paperclip, PlayCircle, Plus, Save, ShieldAlert, Trash2, Workflow, Wrench } from "lucide-react";
import { DashboardTile } from "@/components/dashboard/dashboard-tile";
import type { ExecutionStatus, Process, ProcessActionStatus, ReviewAssessment, ReviewCadence, RiskLevel, RiskStatus } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox } from "@/components/common/filters";
import { ToneBadge } from "@/components/common/badges";
import { useCurrentUser, useDatabase, useLookups, useToday } from "@/hooks/use-data";
import { processAccess } from "@/lib/auth/process-access";
import { FREQUENCY_LABELS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { daysBetween, formatDate } from "@/lib/utils/dates";
import { GOV_HEALTH_META, governanceScore, kpiMet, lifecycle, currentStage, type GovernanceScore, type StageKey, type StageResult, type StageState } from "@/lib/calculations/process-governance";
import { addExecutionUpdate, addLeadershipNote, addReview, canReviewProcess, removeExecutionUpdate, removeRisk, saveAction, saveGovernanceDetails, saveRisk, setActionStatus } from "@/lib/repositories";
import { uid } from "@/lib/utils/random";

/* --------------------------------------------- shared bits --------------------------------------------- */

const STATE_META: Record<StageState, { label: string; ring: string; text: string; tone: "success" | "info" | "warning" | "neutral" }> = {
  done: { label: "Complete", ring: "bg-emerald-500 text-white", text: "text-emerald-600", tone: "success" },
  in_progress: { label: "In progress", ring: "bg-blue-500 text-white", text: "text-blue-600", tone: "info" },
  attention: { label: "Needs attention", ring: "bg-amber-500 text-white", text: "text-amber-600", tone: "warning" },
  pending: { label: "Not started", ring: "bg-slate-300 text-slate-700 dark:bg-slate-600 dark:text-white", text: "text-muted-foreground", tone: "neutral" },
};

const EXEC_META: Record<ExecutionStatus, { label: string; tone: "success" | "info" | "warning" | "danger" }> = {
  on_track: { label: "On track", tone: "info" },
  completed: { label: "Completed", tone: "success" },
  delayed: { label: "Delayed", tone: "warning" },
  blocked: { label: "Blocked", tone: "danger" },
};
const RISK_TONE: Record<RiskLevel, "danger" | "warning" | "neutral"> = { high: "danger", medium: "warning", low: "neutral" };
const ASSESS_META: Record<ReviewAssessment, { label: string; tone: "success" | "warning" | "danger" }> = {
  healthy: { label: "Healthy", tone: "success" },
  needs_attention: { label: "Needs attention", tone: "warning" },
  critical: { label: "Critical", tone: "danger" },
};

function Field({ label, children, className, hint }: { label: string; children: ReactNode; className?: string; hint?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-xs">{label}</Label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Pick<T extends string>({ value, onChange, options, disabled, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; disabled?: boolean; className?: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
      <SelectTrigger className={cn("h-9", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Stage panel. When `onSave` is given, a Save button sits in the header and at the bottom; it is always clickable for
 * people allowed to edit (nothing-to-save is reported, not hidden), and disabled only while saving or without permission.
 */
function Panel({ title, description, children, actions, onSave, busy, canSave = true, noPermission }: { title: string; description?: string; children: ReactNode; actions?: ReactNode; onSave?: () => void; busy?: boolean; canSave?: boolean; noPermission?: string }) {
  const save = onSave ? (
    <Button size="sm" onClick={onSave} disabled={busy || !canSave} title={!canSave ? noPermission : undefined}>
      {busy ? <Loader2 className="animate-spin" /> : <Save />} Save
    </Button>
  ) : null;
  return (
    <section className="card-elevated p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {description ? <p className="mt-0.5 text-xs text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {save}
        </div>
      </div>
      {children}
      {onSave ? (
        <div className="mt-5 flex items-center justify-end gap-3 border-t pt-4">
          {!canSave && noPermission ? <span className="text-xs text-muted-foreground">{noPermission}</span> : null}
          {save}
        </div>
      ) : null}
    </section>
  );
}

const nothingToSave = (what = "Nothing new to save.") => toast.info(what);

async function run(fn: () => Promise<void>, ok: string, setBusy: (b: boolean) => void) {
  setBusy(true);
  try {
    await fn();
    toast.success(ok);
    return true;
  } catch (e) {
    toast.error("Could not save", { description: e instanceof Error ? e.message : undefined });
    return false;
  } finally {
    setBusy(false);
  }
}

function usePeople() {
  const db = useDatabase();
  return useMemo(() => db.employees.filter((e) => e.status !== "inactive").map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}`, hint: e.id })), [db.employees]);
}

function ReadOnly({ value }: { value: ReactNode }) {
  return <div className="flex min-h-9 items-center rounded-md border bg-muted/40 px-3 text-sm">{value}</div>;
}

/* --------------------------------------------- the tab --------------------------------------------- */

export function LifecycleTab({ process: p }: { process: Process }) {
  const db = useDatabase();
  const today = useToday();
  const gov = useMemo(() => governanceScore(p, db.tasks, today), [p, db.tasks, today]);
  const stages = useMemo(() => lifecycle(p, gov, today), [p, gov, today]);
  const [stage, setStage] = useState<StageKey>(() => currentStage(stages).key);
  const done = stages.filter((s) => s.state === "done").length;
  const sel = stages.find((s) => s.key === stage)!;
  const now = currentStage(stages);

  // Summary dashboard numbers.
  const openRisks = (p.risks ?? []).filter((r) => r.status !== "closed");
  const highRisks = openRisks.filter((r) => r.severity === "high").length;
  const openActions = (p.actions ?? []).filter((a) => a.status !== "done");
  const overdueActions = openActions.filter((a) => a.eta && a.eta < today).length;
  const lastUpdate = [...(p.executionUpdates ?? [])].sort((a, b) => b.periodDate.localeCompare(a.periodDate))[0];
  const lastRev = [...(p.reviews ?? [])].sort((a, b) => b.reviewDate.localeCompare(a.reviewDate))[0];
  const healthTone = gov.health === "healthy" ? "success" : gov.health === "needs_attention" ? "warning" : gov.health === "critical" ? "danger" : "neutral";
  const go = (k: StageKey) => () => setStage(k);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
        <DashboardTile label="Health Score" value={gov.score ?? "—"} icon={HeartPulse} tone={healthTone} hint={GOV_HEALTH_META[gov.health].label} onClick={go("monitoring")} />
        <DashboardTile label="Lifecycle Progress" value={`${done}/7`} icon={Workflow} tone="info" hint={`At: ${now.title}`} onClick={go(now.key)} />
        <DashboardTile label="Last Execution" value={lastUpdate ? formatDate(lastUpdate.periodDate, "dd MMM") : "—"} icon={PlayCircle} tone="teal" hint={lastUpdate ? EXEC_META[lastUpdate.status].label : "no update logged"} onClick={go("execution")} />
        <DashboardTile label="Open Risks" value={openRisks.length} icon={ShieldAlert} tone={highRisks ? "danger" : "neutral"} hint={highRisks ? `${highRisks} high severity` : "none high"} onClick={go("monitoring")} />
        <DashboardTile label="Corrective Actions" value={openActions.length} icon={Wrench} tone={overdueActions ? "danger" : "warning"} hint={overdueActions ? `${overdueActions} overdue` : "open"} onClick={go("corrective")} />
        <DashboardTile label="Last Review" value={lastRev ? formatDate(lastRev.reviewDate, "dd MMM") : "Never"} icon={ClipboardCheck} tone="neutral" hint={`${p.reviewCadence ?? "monthly"} cadence`} onClick={go("review")} />
      </div>

      <section className="card-elevated p-4">
        <div className="mb-3">
          <h3 className="text-sm font-semibold">IT Process Governance Lifecycle</h3>
          <p className="text-xs text-muted-foreground">
            {done} of 7 stages complete · currently at <b>{now.title}</b> · click a stage to work on it
          </p>
        </div>
        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {stages.map((s) => (
            <StageCard key={s.key} s={s} active={s.key === stage} onClick={() => setStage(s.key)} />
          ))}
        </ol>
      </section>

      <div className="flex flex-wrap items-center gap-1.5">
        {sel.checks.map((c) => (
          <span key={c.label} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]", c.ok ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
            {c.ok ? <Check className="size-3" /> : <Circle className="size-3" />}
            {c.label}
          </span>
        ))}
      </div>

      {stage === "registration" ? <RegistrationPanel p={p} /> : null}
      {stage === "definition" ? <DefinitionPanel p={p} /> : null}
      {stage === "execution" ? <ExecutionPanel p={p} /> : null}
      {stage === "monitoring" ? <MonitoringPanel p={p} gov={gov} /> : null}
      {stage === "review" ? <ReviewPanel p={p} gov={gov} onAction={() => setStage("corrective")} /> : null}
      {stage === "corrective" ? <CorrectivePanel p={p} /> : null}
      {stage === "leadership" ? <LeadershipPanel p={p} gov={gov} stages={stages} /> : null}
    </div>
  );
}

function StageCard({ s, active, onClick }: { s: StageResult; active: boolean; onClick: () => void }) {
  const m = STATE_META[s.state];
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex h-full w-full flex-col gap-1.5 rounded-xl border bg-card p-3 text-left transition hover:border-primary/40 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active && "border-primary ring-1 ring-primary",
        )}
        aria-pressed={active}
      >
        <div className="flex items-center gap-2">
          <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold", m.ring)}>{s.state === "done" ? <Check className="size-3.5" /> : s.state === "attention" ? <AlertTriangle className="size-3.5" /> : s.index}</span>
          <span className="text-[12.5px] font-semibold leading-tight">{s.title}</span>
        </div>
        <span className={cn("text-[11px] font-medium", m.text)}>{m.label}</span>
        <span className="line-clamp-2 text-[11px] text-muted-foreground">{s.note}</span>
      </button>
    </li>
  );
}

/* ------------------------------------------- 1. Registration ------------------------------------------- */

function RegistrationPanel({ p }: { p: Process }) {
  const db = useDatabase();
  const L = useLookups();
  const people = usePeople();
  const { role, employee } = useCurrentUser();
  const canEdit = processAccess(db, role, employee?.id ?? null, p).manage;
  const init = () => ({ objective: p.objective, backupOwnerId: p.backupOwnerId ?? null, expectedOutcome: p.expectedOutcome ?? "" });
  const [d, setD] = useState(init);
  const [busy, setBusy] = useState(false);
  useEffect(() => setD(init()), [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(d) !== JSON.stringify(init());

  return (
    <Panel
      title="1 · Process Registration"
      description="Every department registers its processes with objective, frequency, owner, backup owner and expected outcome."
      busy={busy}
      canSave={canEdit}
      noPermission="Only the process owner, backup owner, responsible person or a process manager can edit this."
      onSave={() => {
        if (!dirty) return nothingToSave("No changes — registration is already saved.");
        const o = init();
        // Send only what changed, so an untouched (legacy) field never blocks saving another one.
        void run(
          () =>
            saveGovernanceDetails(p.id, {
              ...(d.objective !== o.objective ? { objective: d.objective } : {}),
              ...(d.backupOwnerId !== o.backupOwnerId ? { backupOwnerId: d.backupOwnerId } : {}),
              ...(d.expectedOutcome !== o.expectedOutcome ? { expectedOutcome: d.expectedOutcome } : {}),
            }),
          "Registration saved",
          setBusy,
        );
      }}
    >
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Department">
          <ReadOnly value={p.departmentId ? L.deptName(p.departmentId) : <span className="text-muted-foreground">Organization-wide</span>} />
        </Field>
        <Field label="Frequency">
          <ReadOnly value={FREQUENCY_LABELS[p.frequency]} />
        </Field>
        <Field label="Owner">
          <ReadOnly value={L.empName(p.ownerId)} />
        </Field>
        <Field label="Backup owner" hint="Covers when the owner is unavailable; must differ from the owner.">
          <Combobox value={d.backupOwnerId} onChange={(v) => setD((x) => ({ ...x, backupOwnerId: v }))} options={people.filter((o) => o.value !== p.ownerId)} placeholder="Select backup owner" searchPlaceholder="Search employees…" disabled={!canEdit} />
        </Field>
        <Field label="Objective" className="md:col-span-2">
          <Textarea rows={2} value={d.objective} onChange={(e) => setD((x) => ({ ...x, objective: e.target.value }))} disabled={!canEdit} />
        </Field>
        <Field label="Expected outcome" className="md:col-span-3">
          <Textarea rows={2} value={d.expectedOutcome} onChange={(e) => setD((x) => ({ ...x, expectedOutcome: e.target.value }))} placeholder="e.g. All production changes are approved, tested and documented before release" disabled={!canEdit} />
        </Field>
      </div>
      {canEdit ? (
        <p className="mt-3 text-[11px] text-muted-foreground">
          Department, frequency and owner are part of the process definition —{" "}
          <Link href={`/processes/${p.id}/edit`} className="text-primary hover:underline">
            edit the process
          </Link>{" "}
          to change them.
        </p>
      ) : null}
    </Panel>
  );
}

/* -------------------------------------------- 2. Definition -------------------------------------------- */

function ListEditor({ items, onChange, titleLabel, secondLabel, secondKey, disabled }: { items: { id: string; title: string; [k: string]: string }[]; onChange: (v: { id: string; title: string; [k: string]: string }[]) => void; titleLabel: string; secondLabel: string; secondKey: string; disabled?: boolean }) {
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <div key={it.id} className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <Input value={it.title} placeholder={titleLabel} aria-label={titleLabel} disabled={disabled} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
          <Input value={it[secondKey] ?? ""} placeholder={secondLabel} aria-label={secondLabel} disabled={disabled} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, [secondKey]: e.target.value } : x)))} />
          <Button variant="ghost" size="icon" aria-label="Remove" disabled={disabled} onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <Trash2 />
          </Button>
        </div>
      ))}
      {!disabled ? (
        <Button variant="outline" size="sm" onClick={() => onChange([...items, { id: uid("GOV"), title: "", [secondKey]: "" }])}>
          <Plus /> Add
        </Button>
      ) : null}
      {!items.length && disabled ? <p className="text-xs text-muted-foreground">None defined.</p> : null}
    </div>
  );
}

function DefinitionPanel({ p }: { p: Process }) {
  const db = useDatabase();
  const { role, employee } = useCurrentUser();
  const canEdit = processAccess(db, role, employee?.id ?? null, p).manage;
  const init = () => ({
    slaDays: p.slaDays === null ? "" : String(p.slaDays),
    checkpoints: (p.checkpoints ?? []).map((c) => ({ id: c.id, title: c.title, criteria: c.criteria })),
    requirements: (p.complianceRequirements ?? []).map((c) => ({ id: c.id, title: c.title, reference: c.reference })),
  });
  const [d, setD] = useState(init);
  const [busy, setBusy] = useState(false);
  useEffect(() => setD(init()), [p]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(d) !== JSON.stringify(init());
  const kpis = p.kpis ?? [];

  const save = () => {
    if (!dirty) return nothingToSave("No changes — definition is already saved.");
    void run(
      () =>
        saveGovernanceDetails(p.id, {
          slaDays: d.slaDays === "" ? null : Number(d.slaDays),
          checkpoints: d.checkpoints.map((c) => ({ id: c.id, title: c.title, criteria: c.criteria ?? "" })),
          complianceRequirements: d.requirements.map((c) => ({ id: c.id, title: c.title, reference: c.reference ?? "" })),
        }),
      "Definition saved",
      setBusy,
    );
  };

  return (
    <Panel
      title="2 · Process Definition"
      description="Define the SOP, activities, checkpoints, SLA, KPIs and compliance requirements."
      busy={busy}
      canSave={canEdit}
      noPermission="Only the process owner, backup owner, responsible person or a process manager can edit this."
      onSave={save}
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4">
          <Field label="Standard Operating Procedure (SOP)">
            <ReadOnly
              value={
                p.sopAttachment ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Paperclip className="size-3.5" /> {p.sopAttachment.name}
                  </span>
                ) : (
                  <span className="text-muted-foreground">No SOP document attached — attach it from the Overview tab</span>
                )
              }
            />
          </Field>
          <Field label={`Activities (${p.steps.length})`} hint="Activities are the process steps; edit them in the process editor.">
            {p.steps.length ? (
              <ol className="space-y-1 rounded-md border p-2 text-sm">
                {p.steps.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-muted text-[10px] font-semibold">{i + 1}</span>
                    {s.name}
                    {s.mandatory ? <ToneBadge tone="info">mandatory</ToneBadge> : null}
                    {s.evidenceRequired ? <ToneBadge tone="neutral">evidence</ToneBadge> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <ReadOnly value={<span className="text-muted-foreground">No activities defined</span>} />
            )}
          </Field>
          <Field label="SLA (days per occurrence)">
            <Input type="number" min={0} value={d.slaDays} onChange={(e) => setD((x) => ({ ...x, slaDays: e.target.value }))} disabled={!canEdit} className="max-w-[160px]" />
          </Field>
          <Field label={`KPIs (${kpis.length})`} hint="KPIs are configured under Manage & Track (Super Admin).">
            {kpis.length ? (
              <ul className="space-y-1 rounded-md border p-2 text-sm">
                {kpis.map((k) => (
                  <li key={k.id} className="flex justify-between gap-2">
                    <span>{k.name}</span>
                    <span className="text-xs text-muted-foreground">{k.target ? `target ${k.target}${k.unit ? ` ${k.unit}` : ""}` : "no target"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <ReadOnly value={<span className="text-muted-foreground">No KPIs defined</span>} />
            )}
          </Field>
        </div>
        <div className="space-y-5">
          <Field label="Checkpoints" hint="Control points verified during each execution.">
            <ListEditor items={d.checkpoints} onChange={(v) => setD((x) => ({ ...x, checkpoints: v as typeof x.checkpoints }))} titleLabel="Checkpoint" secondLabel="Pass criteria" secondKey="criteria" disabled={!canEdit} />
          </Field>
          <Field label="Compliance requirements" hint="Policies, standards or audit clauses the process must satisfy.">
            <ListEditor items={d.requirements} onChange={(v) => setD((x) => ({ ...x, requirements: v as typeof x.requirements }))} titleLabel="Requirement" secondLabel="Reference (e.g. ISO 27001 A.12.1)" secondKey="reference" disabled={!canEdit} />
          </Field>
        </div>
      </div>
    </Panel>
  );
}

/* --------------------------------------------- 3. Execution --------------------------------------------- */

function ExecutionPanel({ p }: { p: Process }) {
  const db = useDatabase();
  const today = useToday();
  const { role, employee } = useCurrentUser();
  const canEdit = processAccess(db, role, employee?.id ?? null, p).manage;
  const kpis = p.kpis ?? [];
  const checkpoints = p.checkpoints ?? [];
  const blank = () => ({ periodDate: today, status: "on_track" as ExecutionStatus, kpiValues: {} as Record<string, string>, sla: "na" as "yes" | "no" | "na", missed: "0", checkpointsPassed: [] as string[], notes: "", evidence: [{ name: "", url: "" }] });
  const [d, setD] = useState(blank);
  const [busy, setBusy] = useState(false);
  const updates = [...(p.executionUpdates ?? [])].sort((a, b) => b.periodDate.localeCompare(a.periodDate) || b.at.localeCompare(a.at));

  const submit = async () => {
    const ok = await run(
      () =>
        addExecutionUpdate(p.id, {
          periodDate: d.periodDate,
          status: d.status,
          kpiValues: d.kpiValues,
          slaMet: d.sla === "na" ? null : d.sla === "yes",
          missedActivities: Number(d.missed || 0),
          checkpointsPassed: d.checkpointsPassed,
          notes: d.notes,
          evidence: d.evidence,
        }),
      "Execution update logged",
      setBusy,
    );
    if (ok) setD(blank());
  };

  return (
    <div className="space-y-4">
      <Panel
        title="3 · Process Execution"
        description="The assigned owner executes the process and updates its status, metrics and supporting evidence. Save logs this update to the history below."
        busy={busy}
        canSave={canEdit}
        noPermission="Only the owner, backup owner or responsible person can log execution updates."
        onSave={() => void submit()}
      >
        {canEdit ? (
          <>
          <div className="grid gap-4 md:grid-cols-4">
            <Field label="Period / run date">
              <Input type="date" value={d.periodDate} max={today} onChange={(e) => setD((x) => ({ ...x, periodDate: e.target.value }))} />
            </Field>
            <Field label="Status">
              <Pick value={d.status} onChange={(v) => setD((x) => ({ ...x, status: v }))} options={(Object.keys(EXEC_META) as ExecutionStatus[]).map((k) => ({ value: k, label: EXEC_META[k].label }))} />
            </Field>
            <Field label={`Within SLA${p.slaDays ? ` (${p.slaDays} days)` : ""}?`}>
              <Pick value={d.sla} onChange={(v) => setD((x) => ({ ...x, sla: v }))} options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No — breached" }, { value: "na", label: "Not applicable" }]} />
            </Field>
            <Field label="Missed activities">
              <Input type="number" min={0} value={d.missed} onChange={(e) => setD((x) => ({ ...x, missed: e.target.value }))} />
            </Field>
          </div>

          {kpis.length ? (
            <div className="mt-4">
              <Label className="text-xs">Metrics (KPI values)</Label>
              <div className="mt-1.5 grid gap-3 md:grid-cols-3">
                {kpis.map((k) => (
                  <Field key={k.id} label={`${k.name}${k.target ? ` · target ${k.target}${k.unit ? ` ${k.unit}` : ""}` : ""}`}>
                    {k.type === "yes_no" ? (
                      <Pick value={(d.kpiValues[k.id] ?? "") || "_"} onChange={(v) => setD((x) => ({ ...x, kpiValues: { ...x.kpiValues, [k.id]: v === "_" ? "" : v } }))} options={[{ value: "_", label: "—" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />
                    ) : (
                      <Input type={k.type === "number" || k.type === "percent" ? "number" : k.type === "date" ? "date" : "text"} value={d.kpiValues[k.id] ?? ""} onChange={(e) => setD((x) => ({ ...x, kpiValues: { ...x.kpiValues, [k.id]: e.target.value } }))} />
                    )}
                  </Field>
                ))}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">No KPIs are defined for this process, so no metrics to report. (Add KPIs under Manage &amp; Track.)</p>
          )}

          {checkpoints.length ? (
            <div className="mt-4">
              <Label className="text-xs">Checkpoints passed</Label>
              <div className="mt-1.5 flex flex-wrap gap-3">
                {checkpoints.map((c) => (
                  <label key={c.id} className="flex items-center gap-1.5 text-sm">
                    <Checkbox
                      checked={d.checkpointsPassed.includes(c.id)}
                      onCheckedChange={(v) => setD((x) => ({ ...x, checkpointsPassed: v ? [...x.checkpointsPassed, c.id] : x.checkpointsPassed.filter((id) => id !== c.id) }))}
                    />
                    {c.title}
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Field label="Supporting evidence" hint="Link to the ticket, report, screenshot or document. File names can be noted when there is no link.">
              <div className="space-y-2">
                {d.evidence.map((ev, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
                    <Input placeholder="Name" value={ev.name} onChange={(e) => setD((x) => ({ ...x, evidence: x.evidence.map((v, j) => (j === i ? { ...v, name: e.target.value } : v)) }))} />
                    <Input placeholder="https://…" value={ev.url} onChange={(e) => setD((x) => ({ ...x, evidence: x.evidence.map((v, j) => (j === i ? { ...v, url: e.target.value } : v)) }))} />
                    <Button variant="ghost" size="icon" aria-label="Remove evidence" onClick={() => setD((x) => ({ ...x, evidence: x.evidence.filter((_, j) => j !== i) }))}>
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => setD((x) => ({ ...x, evidence: [...x.evidence, { name: "", url: "" }] }))}>
                  <Plus /> Add evidence
                </Button>
              </div>
            </Field>
            <Field label="Notes">
              <Textarea rows={4} value={d.notes} onChange={(e) => setD((x) => ({ ...x, notes: e.target.value }))} placeholder="What was done, issues, blockers…" />
            </Field>
          </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">Only the owner, backup owner or responsible person can log execution updates.</p>
        )}
      </Panel>

      <Panel title={`Execution history (${updates.length})`}>
        {updates.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  {["Period", "Status", "KPIs on target", "SLA", "Missed", "Evidence", "Notes", "By", ""].map((h) => (
                    <th key={h} className="px-2 py-1.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {updates.map((u) => {
                  const judged = kpis.map((k) => kpiMet(k, u.kpiValues[k.id])).filter((x): x is boolean => x !== null);
                  return (
                    <tr key={u.id} className="border-t align-top">
                      <td className="whitespace-nowrap px-2 py-1.5 font-medium">{formatDate(u.periodDate)}</td>
                      <td className="px-2 py-1.5">
                        <ToneBadge tone={EXEC_META[u.status].tone}>{EXEC_META[u.status].label}</ToneBadge>
                      </td>
                      <td className="px-2 py-1.5">{judged.length ? `${judged.filter(Boolean).length}/${judged.length}` : "—"}</td>
                      <td className="px-2 py-1.5">{u.slaMet === null ? "—" : u.slaMet ? <span className="text-success">Met</span> : <span className="text-danger">Breached</span>}</td>
                      <td className="px-2 py-1.5 tabular-nums">{u.missedActivities}</td>
                      <td className="px-2 py-1.5">
                        {u.evidence.length
                          ? u.evidence.map((e) =>
                              e.url ? (
                                <a key={e.id} href={e.url} target="_blank" rel="noopener noreferrer" className="mr-2 inline-flex items-center gap-0.5 text-primary hover:underline">
                                  {e.name} <ExternalLink className="size-3" />
                                </a>
                              ) : (
                                <span key={e.id} className="mr-2">
                                  {e.name}
                                </span>
                              ),
                            )
                          : "—"}
                      </td>
                      <td className="max-w-[240px] px-2 py-1.5">{u.notes || "—"}</td>
                      <td className="whitespace-nowrap px-2 py-1.5">{u.by}</td>
                      <td className="px-2 py-1.5">
                        {canEdit ? (
                          <Button variant="ghost" size="icon-sm" aria-label="Remove update" onClick={() => run(() => removeExecutionUpdate(p.id, u.id), "Update removed", () => {})}>
                            <Trash2 />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No execution updates yet.</p>
        )}
      </Panel>
    </div>
  );
}

/* --------------------------------------------- 4. Monitoring --------------------------------------------- */

export function ScoreRing({ score, health, size = 120 }: { score: number | null; health: GovernanceScore["health"]; size?: number }) {
  const r = size / 2 - 9;
  const c = 2 * Math.PI * r;
  const color = GOV_HEALTH_META[health].color;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Health score ${score ?? "no data"}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={10} />
      {score !== null ? <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={10} strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} /> : null}
      <text x="50%" y="48%" textAnchor="middle" fontSize={size / 4} fontWeight={700} fill="currentColor">
        {score ?? "—"}
      </text>
      <text x="50%" y="66%" textAnchor="middle" fontSize={11} fill="var(--muted-foreground)">
        {GOV_HEALTH_META[health].label}
      </text>
    </svg>
  );
}

function MonitoringPanel({ p, gov }: { p: Process; gov: GovernanceScore }) {
  const db = useDatabase();
  const L = useLookups();
  const people = usePeople();
  const { role, employee } = useCurrentUser();
  const access = processAccess(db, role, employee?.id ?? null, p);
  const blank = { title: "", severity: "medium" as RiskLevel, ownerId: null as string | null, mitigation: "" };
  const [d, setD] = useState(blank);
  const [statusDraft, setStatusDraft] = useState<Record<string, RiskStatus>>({});
  const [busy, setBusy] = useState(false);
  const risks = [...(p.risks ?? [])].sort((a, b) => (a.status === "closed" ? 1 : 0) - (b.status === "closed" ? 1 : 0) || ["high", "medium", "low"].indexOf(a.severity) - ["high", "medium", "low"].indexOf(b.severity));
  const changed = risks.filter((r) => statusDraft[r.id] && statusDraft[r.id] !== r.status);

  const save = async () => {
    const hasNew = !!d.title.trim();
    if (!hasNew && !changed.length) {
      if (d.ownerId || d.mitigation.trim()) return void toast.error("Describe the risk before saving.");
      return nothingToSave("Nothing new to save — add a risk or change a risk's status first.");
    }
    const ok = await run(
      async () => {
        for (const r of changed) await saveRisk(p.id, { id: r.id, title: r.title, severity: r.severity, status: statusDraft[r.id], ownerId: r.ownerId, mitigation: r.mitigation });
        if (hasNew) await saveRisk(p.id, { ...d, status: "open" });
      },
      hasNew && changed.length ? "Risk added and statuses saved" : hasNew ? "Risk added" : "Risk statuses saved",
      setBusy,
    );
    if (ok) {
      setD(blank);
      setStatusDraft({});
    }
  };

  return (
    <Panel
      title="4 · Performance Monitoring"
      description="Process health is calculated from KPI performance, SLA compliance, missed activities and open risks (last 90 days). Save records new risks and risk status changes."
      busy={busy}
      canSave={access.contribute}
      noPermission="Only people involved in this process can update its risks."
      onSave={() => void save()}
    >
      <div className="flex flex-col gap-6 md:flex-row md:items-center">
        <div className="flex shrink-0 justify-center">
          <ScoreRing score={gov.score} health={gov.health} size={140} />
        </div>
        <div className="flex-1 space-y-3">
          {gov.components.map((c) => (
            <div key={c.key}>
              <div className="mb-1 flex justify-between text-xs">
                <span className="font-medium">
                  {c.label} <span className="font-normal text-muted-foreground">· weight {c.weight}%</span>
                </span>
                <span className="tabular-nums">{c.score === null ? "no data" : Math.round(c.score)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full" style={{ width: `${c.score ?? 0}%`, background: GOV_HEALTH_META[c.score === null ? "no_data" : c.score >= 80 ? "healthy" : c.score >= 60 ? "needs_attention" : "critical"].color }} />
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{c.detail}</p>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-4 text-[11px] text-muted-foreground">Score bands: 80+ Healthy · 60–79 Needs attention · below 60 Critical. Components without data are left out of the weighting.</p>

      <div className="mt-6 border-t pt-5">
        <h4 className="text-sm font-semibold">Risk register ({risks.filter((r) => r.status !== "closed").length} open)</h4>
        <p className="mb-3 text-xs text-muted-foreground">Open risks lower the health score: high −35, medium −15, low −5.</p>
        {access.contribute ? (
          <div className="mb-4 grid gap-2 md:grid-cols-[2fr_130px_1.2fr_2fr]">
            <Input placeholder="New risk — description" value={d.title} onChange={(e) => setD((x) => ({ ...x, title: e.target.value }))} />
            <Pick value={d.severity} onChange={(v) => setD((x) => ({ ...x, severity: v }))} options={[{ value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }]} />
            <Combobox value={d.ownerId} onChange={(v) => setD((x) => ({ ...x, ownerId: v }))} options={people} placeholder="Risk owner" searchPlaceholder="Search employees…" />
            <Input placeholder="Mitigation" value={d.mitigation} onChange={(e) => setD((x) => ({ ...x, mitigation: e.target.value }))} />
          </div>
        ) : null}
        {risks.length ? (
          <ul className="divide-y rounded-lg border">
            {risks.map((r) => {
              const status = statusDraft[r.id] ?? r.status;
              return (
                <li key={r.id} className={cn("flex flex-wrap items-center gap-3 px-3 py-2 text-sm", status === "closed" && "opacity-60")}>
                  <ShieldAlert className={cn("size-4", r.severity === "high" ? "text-danger" : r.severity === "medium" ? "text-warning" : "text-muted-foreground")} />
                  <span className="min-w-[200px] flex-1">
                    <span className="font-medium">{r.title}</span>
                    {r.mitigation ? <span className="block text-xs text-muted-foreground">Mitigation: {r.mitigation}</span> : null}
                  </span>
                  <ToneBadge tone={RISK_TONE[r.severity]}>{r.severity}</ToneBadge>
                  <span className="text-xs text-muted-foreground">{r.ownerId ? L.empName(r.ownerId) : "No owner"}</span>
                  <Pick
                    className={cn("h-8 w-[130px] text-xs", status !== r.status && "border-primary")}
                    value={status}
                    disabled={!access.contribute}
                    onChange={(v: RiskStatus) => setStatusDraft((x) => ({ ...x, [r.id]: v }))}
                    options={[{ value: "open", label: "Open" }, { value: "mitigating", label: "Mitigating" }, { value: "closed", label: "Closed" }]}
                  />
                  {access.manage ? (
                    <Button variant="ghost" size="icon-sm" aria-label="Remove risk" onClick={() => run(() => removeRisk(p.id, r.id), "Risk removed", () => {})}>
                      <Trash2 />
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No risks logged.</p>
        )}
        {changed.length ? <p className="mt-2 text-xs text-primary">{changed.length} unsaved status change{changed.length === 1 ? "" : "s"} — click Save.</p> : null}
      </div>
    </Panel>
  );
}

/* ----------------------------------------------- 5. Review ----------------------------------------------- */

function ReviewPanel({ p, gov, onAction }: { p: Process; gov: GovernanceScore; onAction: () => void }) {
  const db = useDatabase();
  const today = useToday();
  const people = usePeople();
  const { role, employee } = useCurrentUser();
  const canManage = processAccess(db, role, employee?.id ?? null, p).manage;
  const canReview = canReviewProcess(p);
  const savedCadence: ReviewCadence = p.reviewCadence ?? "monthly";
  const [cadence, setCadence] = useState<ReviewCadence>(savedCadence);
  useEffect(() => setCadence(savedCadence), [savedCadence]);
  const suggested: ReviewAssessment = gov.health === "critical" ? "critical" : gov.health === "needs_attention" ? "needs_attention" : "healthy";
  const blank = () => ({ reviewDate: today, assessment: suggested, comments: "", actionRequired: suggested !== "healthy", actionTitle: "", actionNotes: "", actionOwner: (p.ownerId ?? null) as string | null, actionEta: "" });
  const [d, setD] = useState(blank);
  const [busy, setBusy] = useState(false);
  const reviews = [...(p.reviews ?? [])].sort((a, b) => b.reviewDate.localeCompare(a.reviewDate) || b.at.localeCompare(a.at));
  const last = reviews[0];
  const nextDue = last ? new Date(new Date(last.reviewDate).getTime() + (cadence === "weekly" ? 7 : 30) * 864e5).toISOString().slice(0, 10) : today;

  const cadenceChanged = cadence !== savedCadence;
  const submit = async () => {
    // People who manage the process but cannot review it can still save the cadence.
    if (!canReview) {
      if (!cadenceChanged) return nothingToSave("No changes — review cadence is already saved.");
      await run(() => saveGovernanceDetails(p.id, { reviewCadence: cadence }), "Review cadence saved", setBusy);
      return;
    }
    if (d.actionRequired && d.actionTitle.trim() && (!d.actionOwner || !d.actionEta)) {
      toast.error("The corrective action needs a responsible person and a target completion date.");
      return;
    }
    const ok = await run(
      async () => {
        if (cadenceChanged && canManage) await saveGovernanceDetails(p.id, { reviewCadence: cadence });
        await addReview(p.id, {
          cadence,
          reviewDate: d.reviewDate,
          assessment: d.assessment,
          scoreSnapshot: gov.score,
          comments: d.comments,
          actionRequired: d.actionRequired,
          action: d.actionRequired && d.actionTitle.trim() ? { title: d.actionTitle, notes: d.actionNotes, ownerId: d.actionOwner, eta: d.actionEta || null } : null,
        });
      },
      "Review saved",
      setBusy,
    );
    if (ok) {
      const raised = d.actionRequired && d.actionTitle.trim();
      setD(blank());
      if (raised) onAction();
    }
  };

  return (
    <div className="space-y-4">
      <Panel
        title="5 · Review & Assessment"
        description="Department heads review process performance weekly or monthly. Save records this review (and any corrective action raised with it)."
        busy={busy}
        canSave={canReview || canManage}
        noPermission="Reviews are recorded by department heads, leadership or the process reviewer."
        onSave={() => void submit()}
        actions={
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">Cadence</span>
            <Pick className={cn("h-8 w-[120px] text-xs", cadenceChanged && "border-primary")} value={cadence} disabled={!canManage} onChange={(v: ReviewCadence) => setCadence(v)} options={[{ value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }]} />
            <ToneBadge tone={nextDue < today ? "danger" : "info"}>{last ? (nextDue < today ? `overdue since ${formatDate(nextDue)}` : `next due ${formatDate(nextDue)}`) : "first review due"}</ToneBadge>
          </div>
        }
      >
        {canReview ? (
          <div className="space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Review date">
                <Input type="date" value={d.reviewDate} max={today} onChange={(e) => setD((x) => ({ ...x, reviewDate: e.target.value }))} />
              </Field>
              <Field label="Assessment" hint={`Suggested from health score ${gov.score ?? "—"}.`}>
                <Pick value={d.assessment} onChange={(v) => setD((x) => ({ ...x, assessment: v, actionRequired: v !== "healthy" }))} options={(Object.keys(ASSESS_META) as ReviewAssessment[]).map((k) => ({ value: k, label: ASSESS_META[k].label }))} />
              </Field>
              <Field label="Corrective action">
                <label className="flex h-9 items-center gap-2 text-sm">
                  <Checkbox checked={d.actionRequired} onCheckedChange={(v) => setD((x) => ({ ...x, actionRequired: !!v }))} /> Corrective action required
                </label>
              </Field>
              <Field label="Comments" className="md:col-span-3">
                <Textarea rows={3} value={d.comments} onChange={(e) => setD((x) => ({ ...x, comments: e.target.value }))} placeholder="Observations on KPIs, SLA, missed activities and risks" />
              </Field>
            </div>
            {d.actionRequired ? (
              <div className="rounded-lg border border-warning/40 bg-warning-soft/40 p-3">
                <p className="mb-2 text-xs font-medium">Raise a corrective action with this review (optional — you can also add it in stage 6)</p>
                <div className="grid gap-3 md:grid-cols-4">
                  <Field label="Action" className="md:col-span-2">
                    <Input value={d.actionTitle} onChange={(e) => setD((x) => ({ ...x, actionTitle: e.target.value }))} placeholder="What must be fixed" />
                  </Field>
                  <Field label="Responsible person">
                    <Combobox value={d.actionOwner} onChange={(v) => setD((x) => ({ ...x, actionOwner: v }))} options={people} placeholder="Select person" searchPlaceholder="Search employees…" />
                  </Field>
                  <Field label="Target completion date">
                    <Input type="date" min={today} value={d.actionEta} onChange={(e) => setD((x) => ({ ...x, actionEta: e.target.value }))} />
                  </Field>
                  <Field label="Action plan" className="md:col-span-4">
                    <Textarea rows={2} value={d.actionNotes} onChange={(e) => setD((x) => ({ ...x, actionNotes: e.target.value }))} placeholder="Steps to bring the process back on track" />
                  </Field>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Reviews are recorded by department heads, leadership or the process reviewer.{canManage ? " You can change and save the review cadence." : ""}</p>
        )}
      </Panel>

      <Panel title={`Review history (${reviews.length})`}>
        {reviews.length ? (
          <ul className="space-y-2">
            {reviews.map((r) => (
              <li key={r.id} className="rounded-lg border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{formatDate(r.reviewDate)}</span>
                  <ToneBadge tone="neutral">{r.cadence}</ToneBadge>
                  <ToneBadge tone={ASSESS_META[r.assessment].tone}>{ASSESS_META[r.assessment].label}</ToneBadge>
                  <span className="text-xs text-muted-foreground">score {r.scoreSnapshot ?? "—"}</span>
                  {r.actionRequired ? <ToneBadge tone="warning">action required</ToneBadge> : null}
                  <span className="ml-auto text-xs text-muted-foreground">by {r.reviewer}</span>
                </div>
                {r.comments ? <p className="mt-1.5 whitespace-pre-wrap text-[13px] text-muted-foreground">{r.comments}</p> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No reviews recorded yet.</p>
        )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------- 6. Corrective action ------------------------------------------- */

function CorrectivePanel({ p }: { p: Process }) {
  const db = useDatabase();
  const today = useToday();
  const L = useLookups();
  const people = usePeople();
  const { role, employee } = useCurrentUser();
  const access = processAccess(db, role, employee?.id ?? null, p);
  const blank = { title: "", notes: "", ownerId: (p.ownerId ?? null) as string | null, eta: "" };
  const [d, setD] = useState(blank);
  const [statusDraft, setStatusDraft] = useState<Record<string, ProcessActionStatus>>({});
  const [busy, setBusy] = useState(false);
  const actions = [...(p.actions ?? [])].sort((a, b) => (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0) || (a.eta ?? "9999").localeCompare(b.eta ?? "9999"));
  const changed = actions.filter((a) => statusDraft[a.id] && statusDraft[a.id] !== a.status);
  const canMoveAny = access.manage || actions.some((a) => !!employee && a.ownerId === employee.id);

  const save = async () => {
    const hasNew = !!d.title.trim();
    if (!hasNew && !changed.length) {
      if (d.notes.trim() || d.eta) return void toast.error("Describe the action plan before saving.");
      return nothingToSave("Nothing new to save — add an action or change an action's status first.");
    }
    if (hasNew && (!d.ownerId || !d.eta)) return void toast.error("A corrective action needs a responsible person and a target completion date.");
    const ok = await run(
      async () => {
        for (const a of changed) await setActionStatus(p.id, a.id, statusDraft[a.id]);
        if (hasNew) await saveAction(p.id, { title: d.title, notes: d.notes, ownerId: d.ownerId, eta: d.eta, status: "open" });
      },
      hasNew && changed.length ? "Action added and statuses saved" : hasNew ? "Corrective action added" : "Action statuses saved",
      setBusy,
    );
    if (ok) {
      setD(blank);
      setStatusDraft({});
    }
  };

  return (
    <Panel
      title="6 · Corrective Action"
      description="Processes requiring attention get an action plan, a responsible person and a target completion date. Save adds the new action and any status changes."
      busy={busy}
      canSave={canMoveAny}
      noPermission="Only the process owner, a process manager or an action's responsible person can update corrective actions."
      onSave={() => void save()}
    >
      {access.manage ? (
        <div className="mb-4 grid gap-2 md:grid-cols-[2fr_1.2fr_170px]">
          <Input placeholder="New action plan — what will be done" value={d.title} onChange={(e) => setD((x) => ({ ...x, title: e.target.value }))} />
          <Combobox value={d.ownerId} onChange={(v) => setD((x) => ({ ...x, ownerId: v }))} options={people} placeholder="Responsible person" searchPlaceholder="Search employees…" />
          <Input type="date" min={today} value={d.eta} onChange={(e) => setD((x) => ({ ...x, eta: e.target.value }))} aria-label="Target completion date" title="Target completion date" />
          <Textarea className="md:col-span-3" rows={2} placeholder="Details / steps (optional)" value={d.notes} onChange={(e) => setD((x) => ({ ...x, notes: e.target.value }))} />
        </div>
      ) : null}
      {actions.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                {["Action plan", "Responsible", "Target date", "Source", "Status"].map((h) => (
                  <th key={h} className="px-2 py-1.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {actions.map((a) => {
                const overdue = a.status !== "done" && !!a.eta && a.eta < today;
                const canMove = access.manage || (!!employee && a.ownerId === employee.id);
                return (
                  <tr key={a.id} className={cn("border-t align-top", a.status === "done" && "opacity-60")}>
                    <td className="max-w-[320px] px-2 py-1.5">
                      <span className="font-medium">{a.title}</span>
                      {a.notes ? <span className="block text-muted-foreground">{a.notes}</span> : null}
                    </td>
                    <td className="px-2 py-1.5">{a.ownerId ? L.empName(a.ownerId) : <span className="text-danger">Not set</span>}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {a.eta ? formatDate(a.eta) : <span className="text-danger">Not set</span>}
                      {overdue ? <span className="ml-1 text-danger">· {daysBetween(a.eta!, today)}d overdue</span> : null}
                    </td>
                    <td className="px-2 py-1.5">{a.reviewId ? <ToneBadge tone="info">Review</ToneBadge> : <ToneBadge tone="neutral">Manual</ToneBadge>}</td>
                    <td className="px-2 py-1.5">
                      <Pick
                        className={cn("h-8 w-[130px] text-xs", statusDraft[a.id] && statusDraft[a.id] !== a.status && "border-primary")}
                        value={statusDraft[a.id] ?? a.status}
                        disabled={!canMove}
                        onChange={(v: ProcessActionStatus) => setStatusDraft((x) => ({ ...x, [a.id]: v }))}
                        options={[{ value: "open", label: "Open" }, { value: "in_progress", label: "In progress" }, { value: "done", label: "Done" }]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No corrective actions.</p>
      )}
      {changed.length ? <p className="mt-2 text-xs text-primary">{changed.length} unsaved status change{changed.length === 1 ? "" : "s"} — click Save.</p> : null}
    </Panel>
  );
}

/* ------------------------------------------- 7. Leadership review ------------------------------------------- */

function LeadershipPanel({ p, gov, stages }: { p: Process; gov: GovernanceScore; stages: StageResult[] }) {
  const L = useLookups();
  const today = useToday();
  const openActions = (p.actions ?? []).filter((a) => a.status !== "done");
  const overdue = openActions.filter((a) => a.eta && a.eta < today).length;
  const openRisks = (p.risks ?? []).filter((r) => r.status !== "closed").length;
  const reviews = [...(p.reviews ?? [])].sort((a, b) => a.reviewDate.localeCompare(b.reviewDate)).filter((r) => r.scoreSnapshot !== null);
  const trend = reviews.length >= 2 ? reviews[reviews.length - 1].scoreSnapshot! - reviews[0].scoreSnapshot! : null;
  const rows: [string, ReactNode][] = [
    ["Health", <ToneBadge key="h" tone={GOV_HEALTH_META[gov.health].tone}>{gov.score ?? "—"} · {GOV_HEALTH_META[gov.health].label}</ToneBadge>],
    ["Owner / backup", `${L.empName(p.ownerId)} / ${p.backupOwnerId ? L.empName(p.backupOwnerId) : "none"}`],
    ["Open risks", openRisks],
    ["Open corrective actions", `${openActions.length}${overdue ? ` (${overdue} overdue)` : ""}`],
    ["Improvement trend", trend === null ? "Needs two scored reviews" : `${trend >= 0 ? "+" : ""}${trend} pts across ${reviews.length} reviews`],
    ["Lifecycle", `${stages.filter((s) => s.state === "done").length}/7 stages complete`],
  ];
  const canRemark = canReviewProcess(p);
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const notes = [...(p.leadershipNotes ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  const save = async () => {
    if (!remark.trim()) return nothingToSave("Nothing new to save — write a leadership remark first.");
    if (await run(() => addLeadershipNote(p.id, remark), "Leadership remark saved", setBusy)) setRemark("");
  };
  return (
    <Panel
      title="7 · Leadership Review"
      description="Leadership gets a consolidated view of process health, risks, ownership and improvement trends across all processes. Save records a leadership remark or decision."
      busy={busy}
      canSave={canRemark}
      noPermission="Leadership remarks are recorded by leadership, department heads or the process reviewer."
      onSave={() => void save()}
      actions={
        <Button asChild size="sm">
          <Link href="/processes/leadership">
            Open Leadership Review <ArrowRight />
          </Link>
        </Button>
      }
    >
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{k}</dt>
            <dd className="mt-0.5 text-sm">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 space-y-3 border-t pt-4">
        <Field label="Leadership remark / decision">
          <Textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} disabled={!canRemark} placeholder="e.g. Approved additional approver headcount; revisit SLA next quarter" />
        </Field>
        {notes.length ? (
          <ul className="space-y-2">
            {notes.map((n) => (
              <li key={n.id} className="rounded-lg border bg-muted/30 p-2.5 text-sm">
                <div className="mb-0.5 flex justify-between text-[11px] text-muted-foreground">
                  <span className="font-medium text-foreground">{n.by}</span>
                  <span>{formatDate(n.at.slice(0, 10))}</span>
                </div>
                <p className="whitespace-pre-wrap text-[13px]">{n.text}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No leadership remarks yet.</p>
        )}
      </div>
    </Panel>
  );
}

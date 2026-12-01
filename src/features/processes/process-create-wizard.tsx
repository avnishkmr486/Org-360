"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, ChevronLeft, ChevronRight, Loader2, Plus, Trash2 } from "lucide-react";
import type { Frequency, KpiType, ReviewCadence } from "@/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Combobox } from "@/components/common/filters";
import { useCurrentUser, useDatabase, useToday } from "@/hooks/use-data";
import { createProcess, saveGovernanceDetails, saveKpi, setItemLabel } from "@/lib/repositories";
import { FREQUENCY_LABELS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { KPI_TYPES } from "./kpi-settings";
import { PROCESS_TEMPLATES, STANDARD_FIELDS, type TemplateColumn } from "./process-templates";

function F({ label, children, className, hint }: { label: string; children: React.ReactNode; className?: string; hint?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-xs">{label}</Label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

const STEPS = ["Basics", "What it tracks", "Governance", "Review"] as const;

/** "Add New Process": a short guided workflow. The process lands on the Process Management grid when done. */
export function ProcessCreateWizard({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated?: (id: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">{open ? <Wizard onClose={() => onOpenChange(false)} onCreated={onCreated} /> : null}</DialogContent>
    </Dialog>
  );
}

function Wizard({ onClose, onCreated }: { onClose: () => void; onCreated?: (id: string) => void }) {
  const db = useDatabase();
  const today = useToday();
  const router = useRouter();
  const { user, can } = useCurrentUser();
  const canTarget = can("processes.configure_kpis");
  const cfg = db.settings.processConfig;
  const categories = db.processCategories.filter((c) => c.status === "active");
  const people = db.employees.filter((e) => e.status !== "inactive").map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}`, hint: e.id }));

  const [step, setStep] = useState(0);
  // 1 · basics
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(categories[0]?.id ?? null);
  const [departmentId, setDepartmentId] = useState<string | null>(db.employees.find((e) => e.id === user.employeeId)?.departmentId ?? null);
  const [ownerId, setOwnerId] = useState<string | null>(user.employeeId);
  const [backupOwnerId, setBackupOwnerId] = useState<string | null>(null);
  const [frequency, setFrequency] = useState<Frequency>(cfg.defaultFrequency);
  const [start, setStart] = useState(today);
  // 2 · tracking
  const [templateKey, setTemplateKey] = useState("general");
  const [itemLabel, setItemLabelDraft] = useState("Item");
  const [columns, setColumns] = useState<TemplateColumn[]>(PROCESS_TEMPLATES[0].columns);
  const [newCol, setNewCol] = useState<{ name: string; type: KpiType }>({ name: "", type: "text" });
  // 3 · governance
  const [expectedOutcome, setExpectedOutcome] = useState("");
  const [slaDays, setSlaDays] = useState("");
  const [reviewCadence, setReviewCadence] = useState<ReviewCadence>("monthly");
  const [reviewerId, setReviewerId] = useState<string | null>(null);
  const [activate, setActivate] = useState(true);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pickTemplate = (key: string) => {
    const t = PROCESS_TEMPLATES.find((x) => x.key === key)!;
    setTemplateKey(key);
    setItemLabelDraft(t.itemLabel);
    setColumns(t.columns);
  };

  const validate = (s: number): string => {
    if (s === 0) {
      if (name.trim().length < 3) return "Give the process a name (at least 3 characters).";
      if (!categoryId) return "Choose a category.";
      if (!departmentId) return "Choose the department this process belongs to.";
      if (!ownerId) return "Choose an owner.";
      if (backupOwnerId && backupOwnerId === ownerId) return "The backup owner must be someone other than the owner.";
    }
    if (s === 1) {
      const names = columns.map((c) => c.name.trim().toLowerCase()).filter(Boolean);
      if (new Set(names).size !== names.length) return "Two columns have the same name.";
    }
    if (s === 2 && slaDays && (Number.isNaN(Number(slaDays)) || Number(slaDays) < 0)) return "SLA must be a positive number of days.";
    return "";
  };
  const next = () => {
    const e = validate(step);
    setError(e);
    if (!e) setStep((s) => s + 1);
  };

  const addColumn = () => {
    const n = newCol.name.trim();
    if (!n) return;
    if (columns.some((c) => c.name.toLowerCase() === n.toLowerCase())) return setError(`There is already a column named "${n}".`);
    setColumns((c) => [...c, { name: n, type: newCol.type, target: "", unit: "", description: "" }]);
    setNewCol({ name: "", type: "text" });
    setError("");
  };

  const create = async () => {
    for (const s of [0, 1, 2]) {
      const e = validate(s);
      if (e) {
        setError(e);
        setStep(s);
        return;
      }
    }
    setSaving(true);
    setError("");
    try {
      const p = await createProcess({
        name: name.trim(),
        categoryId: categoryId!,
        description: description.trim(),
        objective: "",
        departmentId: departmentId!,
        priority: "medium",
        status: activate ? "active" : "draft",
        riskLevel: "medium",
        tags: [PROCESS_TEMPLATES.find((t) => t.key === templateKey)!.label],
        scope: { level: "department", departmentIds: [departmentId!], teamIds: [], employeeIds: [] },
        escalationContactId: null,
        stakeholderIds: [],
        applicableTeamIds: [],
        applicableBandIds: [],
        ownerId: ownerId!,
        responsibleId: null,
        reviewerId,
        frequency,
        customIntervalDays: null,
        effectiveDate: start,
        expiryDate: null,
        slaDays: slaDays ? Number(slaDays) : null,
        successMetric: "",
        meetingDate: null,
        meetingAgenda: "",
        meetingAttendeeIds: [],
        meetingNotes: "",
        followUpDate: null,
        followUpAction: "",
        followUpOwnerId: null,
        nextReviewDate: null,
        lastReviewedOn: null,
        references: [],
        remarks: "",
        complianceThreshold: cfg.defaultThreshold,
        isMandatory: true,
        requiresApproval: cfg.approvalRequiredByDefault,
        sopAttachment: null,
        steps: [{ id: `STP-${Date.now().toString(36)}`, name: "Complete the process", description: "", instructions: "", mandatory: true, expectedMinutes: 30, evidenceRequired: cfg.evidenceRequiredByDefault, approvalRequired: false }],
      });

      // Tracking set-up and governance details. The process already exists, so problems here are reported, not fatal.
      const problems: string[] = [];
      const attempt = async (f: () => Promise<unknown>) => {
        try {
          await f();
        } catch (e) {
          problems.push(e instanceof Error ? e.message : String(e));
        }
      };
      if ((itemLabel.trim() || "Item") !== "Item") await attempt(() => setItemLabel(p.id, itemLabel));
      for (const c of columns.filter((x) => x.name.trim())) await attempt(() => saveKpi(p.id, { ...c, target: canTarget ? c.target : "" }));
      await attempt(() => saveGovernanceDetails(p.id, { reviewCadence, ...(backupOwnerId ? { backupOwnerId } : {}), ...(expectedOutcome.trim() ? { expectedOutcome } : {}) }));

      toast.success("Process added", {
        description: `${p.id} · ${p.name} is now on the Process Management grid.${problems.length ? ` Some set-up was skipped: ${problems[0]}` : ""}`,
        action: { label: "Open", onClick: () => router.push(`/processes/${p.id}`) },
      });
      onCreated?.(p.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the process.");
    } finally {
      setSaving(false);
    }
  };

  const empName = (id: string | null) => (id ? (people.find((x) => x.value === id)?.label ?? id) : "—");

  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle>Add new process</DialogTitle>
        <DialogDescription>Four short steps. You can change anything later on the process page.</DialogDescription>
      </DialogHeader>

      {/* stepper */}
      <ol className="flex items-center gap-1">
        {STEPS.map((s, i) => (
          <li key={s} className="flex flex-1 items-center gap-2">
            <button
              type="button"
              disabled={i > step}
              onClick={() => setStep(i)}
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                i < step ? "bg-emerald-500 text-white" : i === step ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
              aria-label={`Step ${i + 1}: ${s}`}
            >
              {i < step ? <Check className="size-3.5" /> : i + 1}
            </button>
            <span className={cn("hidden truncate text-xs sm:block", i === step ? "font-semibold" : "text-muted-foreground")}>{s}</span>
            {i < STEPS.length - 1 ? <span className="h-px flex-1 bg-border" /> : null}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <F label="Process name *" className="sm:col-span-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekly Design Discussion" autoFocus />
          </F>
          <F label="Category *">
            <Combobox value={categoryId} onChange={setCategoryId} options={categories.map((c) => ({ value: c.id, label: c.name }))} placeholder="Select category" allowClear={false} />
          </F>
          <F label="Department *">
            <Combobox value={departmentId} onChange={setDepartmentId} options={db.departments.filter((d) => d.status === "active").map((d) => ({ value: d.id, label: d.name }))} placeholder="Select department" allowClear={false} />
          </F>
          <F label="Owner *">
            <Combobox value={ownerId} onChange={setOwnerId} options={people} placeholder="Who owns it?" searchPlaceholder="Search employees…" allowClear={false} />
          </F>
          <F label="Backup owner" hint="Covers when the owner is away">
            <Combobox value={backupOwnerId} onChange={setBackupOwnerId} options={people.filter((x) => x.value !== ownerId)} placeholder="Optional" searchPlaceholder="Search employees…" />
          </F>
          <F label="How often it runs">
            <Select value={frequency} onValueChange={(v) => setFrequency(v as Frequency)}>
              <SelectTrigger aria-label="Frequency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(FREQUENCY_LABELS) as Frequency[])
                  .filter((f) => f !== "custom")
                  .map((f) => (
                    <SelectItem key={f} value={f}>
                      {FREQUENCY_LABELS[f]}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </F>
          <F label="Start date">
            <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </F>
          <F label="Description" className="sm:col-span-2">
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this process for?" />
          </F>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="space-y-4">
          <F label="Type of process" hint="Picks sensible columns — every one can be changed.">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PROCESS_TEMPLATES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => pickTemplate(t.key)}
                  className={cn("rounded-xl border p-3 text-left transition", templateKey === t.key ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50")}
                >
                  <div className="text-sm font-semibold">{t.label}</div>
                  <div className="text-[11px] text-muted-foreground">{t.hint}</div>
                </button>
              ))}
            </div>
          </F>
          <F label="Each row is a…" hint="e.g. Design, Release, Ticket, Test cycle">
            <Input value={itemLabel} onChange={(e) => setItemLabelDraft(e.target.value)} className="max-w-xs" />
          </F>
          <div>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Standard fields (every process)</h4>
            <div className="flex flex-wrap gap-1.5">
              {STANDARD_FIELDS.map((f) => (
                <span key={f.name} title={f.hint} className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:bg-muted dark:text-foreground">
                  {f.name}
                </span>
              ))}
            </div>
          </div>
          <div>
            <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Extra columns ({columns.length})</h4>
            <ul className="divide-y rounded-lg border">
              {columns.map((c, i) => (
                <li key={`${c.name}-${i}`} className="flex items-center gap-2 px-3 py-2">
                  <Input
                    value={c.name}
                    onChange={(e) => setColumns((cs) => cs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    className="h-8 flex-1 text-sm"
                    aria-label="Column name"
                  />
                  <Select value={c.type} onValueChange={(v) => setColumns((cs) => cs.map((x, j) => (j === i ? { ...x, type: v as KpiType, target: "" } : x)))}>
                    <SelectTrigger size="sm" className="h-8 w-32 text-xs" aria-label="Column type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(KPI_TYPES) as KpiType[]).map((t) => (
                        <SelectItem key={t} value={t}>
                          {KPI_TYPES[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="w-24 truncate text-[11px] text-muted-foreground" title={c.target && canTarget ? "KPI target" : ""}>
                    {c.target && canTarget ? `target ${c.type === "yes_no" ? (c.target === "yes" ? "Yes" : "No") : c.target}${c.type === "percent" ? "%" : ""}` : "column"}
                  </span>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${c.name}`} onClick={() => setColumns((cs) => cs.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
              <li className="flex items-center gap-2 bg-muted/30 px-3 py-2">
                <Input
                  value={newCol.name}
                  onChange={(e) => setNewCol((n) => ({ ...n, name: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addColumn();
                    }
                  }}
                  placeholder="Add your own column…"
                  className="h-8 flex-1 text-sm"
                />
                <Select value={newCol.type} onValueChange={(v) => setNewCol((n) => ({ ...n, type: v as KpiType }))}>
                  <SelectTrigger size="sm" className="h-8 w-32 text-xs" aria-label="New column type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(KPI_TYPES) as KpiType[]).map((t) => (
                      <SelectItem key={t} value={t}>
                        {KPI_TYPES[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" size="sm" variant="outline" onClick={addColumn} disabled={!newCol.name.trim()}>
                  <Plus /> Add
                </Button>
              </li>
            </ul>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {canTarget ? "Columns with a target are KPIs and feed each row’s health." : "Targets on template KPIs are set by a Super Admin; your columns are added without targets."} More columns can be added any time on the process page.
            </p>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <F label="Expected outcome" className="sm:col-span-2" hint="What good looks like — used in reviews.">
            <Textarea rows={2} value={expectedOutcome} onChange={(e) => setExpectedOutcome(e.target.value)} placeholder="e.g. Every design is reviewed and approved before development starts" />
          </F>
          <F label="SLA (days)" hint="Max days to complete one run">
            <Input type="number" min={0} value={slaDays} onChange={(e) => setSlaDays(e.target.value)} placeholder="Optional" />
          </F>
          <F label="Review cadence">
            <Select value={reviewCadence} onValueChange={(v) => setReviewCadence(v as ReviewCadence)}>
              <SelectTrigger aria-label="Review cadence">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
          </F>
          <F label="Reviewer" hint="Assesses the process each cycle">
            <Combobox value={reviewerId} onChange={setReviewerId} options={people} placeholder="Optional" searchPlaceholder="Search employees…" />
          </F>
          <label className="flex items-start gap-3 rounded-lg border bg-muted/30 p-3 text-sm sm:col-span-2">
            <Switch checked={activate} onCheckedChange={setActivate} aria-label="Activate now" />
            <span>
              <span className="font-medium">Activate now</span>
              <span className="block text-xs text-muted-foreground">Leave off to save it as a draft while you set it up.</span>
            </span>
          </label>
        </div>
      ) : null}

      {step === 3 ? (
        <dl className="grid gap-x-6 gap-y-3 rounded-xl border p-4 text-sm sm:grid-cols-2">
          {[
            ["Process", name],
            ["Category", categories.find((c) => c.id === categoryId)?.name ?? "—"],
            ["Department", db.departments.find((d) => d.id === departmentId)?.name ?? "—"],
            ["Owner / Backup", `${empName(ownerId)} / ${empName(backupOwnerId)}`],
            ["Frequency", FREQUENCY_LABELS[frequency]],
            ["Start date", start],
            ["Tracks", `${itemLabel || "Item"} · ${PROCESS_TEMPLATES.find((t) => t.key === templateKey)!.label}`],
            ["Columns", `${STANDARD_FIELDS.length} standard + ${columns.filter((c) => c.name.trim()).length} extra`],
            ["SLA / Review", `${slaDays ? `${slaDays} days` : "No SLA"} · ${reviewCadence === "weekly" ? "Weekly" : "Monthly"} review`],
            ["Status", activate ? "Active" : "Draft"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={step === 0 ? onClose : () => setStep((s) => s - 1)} disabled={saving}>
          {step === 0 ? "Cancel" : (
            <>
              <ChevronLeft /> Back
            </>
          )}
        </Button>
        {step < STEPS.length - 1 ? (
          <Button type="button" onClick={next}>
            Next <ChevronRight />
          </Button>
        ) : (
          <Button type="button" onClick={create} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Check />} Create process
          </Button>
        )}
      </div>
    </div>
  );
}

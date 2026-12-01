/* IT Process Governance Lifecycle — score, stages and repository flow. Run: npx tsx scripts/governance-check.ts */
import assert from "node:assert/strict";
import { getDb, resetDb, TODAY } from "@/lib/store/mock-db";
import { setUiState } from "@/lib/store/ui-store";
import * as repo from "@/lib/repositories";
import { canAccessPath } from "@/lib/navigation";
import { currentStage, governanceScore, healthFromScore, kpiMet, lifecycle } from "@/lib/calculations/process-governance";
import { addDaysISO } from "@/lib/utils/dates";
import { processSignals } from "@/lib/calculations/process-anomalies";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  resetDb();
  console.log("Governance lifecycle");

  await test("seed data scores without errors; saved processes need no new fields", () => {
    const db = getDb();
    for (const p of db.processes) {
      const g = governanceScore(p, db.tasks, TODAY);
      assert.ok(g.score === null || (g.score >= 0 && g.score <= 100));
      const st = lifecycle(p, g, TODAY);
      assert.equal(st.length, 7);
      assert.ok(currentStage(st));
    }
  });

  await test("score bands and KPI target checks", () => {
    assert.equal(healthFromScore(85), "healthy");
    assert.equal(healthFromScore(70), "needs_attention");
    assert.equal(healthFromScore(40), "critical");
    assert.equal(healthFromScore(null), "no_data");
    const k = { id: "k", name: "Uptime", type: "percent" as const, target: "99", unit: "%", description: "" };
    assert.equal(kpiMet(k, "99.5"), true);
    assert.equal(kpiMet(k, "98"), false);
    assert.equal(kpiMet(k, ""), null);
    assert.equal(kpiMet({ ...k, type: "yes_no", target: "yes" }, "Yes"), true);
  });

  await test("registration → definition → execution → risks → review → corrective action flow", async () => {
    setUiState({ currentUserId: "USR-01" }); // Super Admin
    const p0 = getDb().processes.find((p) => p.status === "active")!;
    const backup = getDb().employees.find((e) => e.status === "active" && e.id !== p0.ownerId)!;

    await assert.rejects(repo.saveGovernanceDetails(p0.id, { backupOwnerId: p0.ownerId }), /backup owner/i);
    await repo.saveGovernanceDetails(p0.id, { backupOwnerId: backup.id, expectedOutcome: "Changes released safely" });
    let p = getDb().processes.find((x) => x.id === p0.id)!;
    let st = lifecycle(p, governanceScore(p, getDb().tasks, TODAY), TODAY);
    assert.equal(p.backupOwnerId, backup.id);
    assert.ok(st[0].checks.find((c) => c.label === "Backup owner")!.ok);
    assert.ok(st[0].checks.find((c) => c.label === "Expected outcome")!.ok);

    await repo.saveGovernanceDetails(p0.id, {
      slaDays: 3,
      checkpoints: [{ id: "c1", title: "Change approved", criteria: "CAB sign-off" }, { id: "c2", title: "  ", criteria: "" }],
      complianceRequirements: [{ id: "r1", title: "Change management policy", reference: "ISO 27001 A.12.1.2" }],
    });
    p = getDb().processes.find((x) => x.id === p0.id)!;
    assert.equal(p.checkpoints!.length, 1, "blank checkpoints are dropped");
    assert.equal(p.complianceRequirements!.length, 1);

    const versionBefore = p.version;
    await repo.addExecutionUpdate(p0.id, { periodDate: TODAY, status: "completed", kpiValues: {}, slaMet: false, missedActivities: 2, checkpointsPassed: ["c1"], notes: "Ran", evidence: [{ name: "Ticket", url: "https://example.com/1" }] });
    p = getDb().processes.find((x) => x.id === p0.id)!;
    assert.equal(p.version, versionBefore, "lifecycle updates do not bump the process version");
    assert.equal(p.executionUpdates!.length, 1);
    const g1 = governanceScore(p, getDb().tasks, TODAY);
    assert.equal(g1.components.find((c) => c.key === "sla")!.score, 0, "breached SLA scores 0");

    await repo.saveRisk(p0.id, { title: "Single approver", severity: "high", status: "open", ownerId: backup.id, mitigation: "" });
    p = getDb().processes.find((x) => x.id === p0.id)!;
    const g2 = governanceScore(p, getDb().tasks, TODAY);
    assert.equal(g2.openRisks.high, 1);
    assert.equal(g2.components.find((c) => c.key === "risk")!.score, 65);

    await assert.rejects(repo.addReview(p0.id, { cadence: "weekly", reviewDate: TODAY, assessment: "critical", scoreSnapshot: g2.score, comments: "", actionRequired: true, action: { title: "Fix", notes: "", ownerId: null, eta: null } }), /responsible person/);
    await repo.addReview(p0.id, { cadence: "weekly", reviewDate: TODAY, assessment: "critical", scoreSnapshot: g2.score, comments: "SLA breached", actionRequired: true, action: { title: "Add second approver", notes: "", ownerId: backup.id, eta: addDaysISO(TODAY, 7) } });
    p = getDb().processes.find((x) => x.id === p0.id)!;
    assert.equal(p.reviews!.length, 1);
    assert.equal(p.lastReviewedOn, TODAY);
    const ca = p.actions!.find((a) => a.title === "Add second approver")!;
    assert.equal(ca.reviewId, p.reviews![0].id);
    st = lifecycle(p, governanceScore(p, getDb().tasks, TODAY), TODAY);
    assert.equal(st.find((s) => s.key === "review")!.state, "done");
    assert.ok(st.find((s) => s.key === "corrective")!.checks.find((c) => c.label === "Action plan in place")!.ok);

    await repo.saveRisk(p0.id, { id: p.risks![0].id, title: "Single approver", severity: "high", status: "closed", ownerId: backup.id, mitigation: "Second approver added" });
    p = getDb().processes.find((x) => x.id === p0.id)!;
    assert.equal(governanceScore(p, getDb().tasks, TODAY).openRisks.high, 0);
    assert.ok(p.risks![0].closedAt);
  });

  await test("employees outside a process cannot log execution or review it", async () => {
    const p0 = getDb().processes.find((p) => p.status === "active")!;
    const outsider = getDb().users.find((u) => u.role === "employee" && u.employeeId && u.employeeId !== p0.ownerId && u.employeeId !== p0.backupOwnerId && u.employeeId !== p0.responsibleId && u.employeeId !== p0.reviewerId);
    if (!outsider) return;
    setUiState({ currentUserId: outsider.id });
    await assert.rejects(repo.addExecutionUpdate(p0.id, { periodDate: TODAY, status: "on_track", kpiValues: {}, slaMet: null, missedActivities: 0, checkpointsPassed: [], notes: "", evidence: [] }));
    await assert.rejects(repo.addReview(p0.id, { cadence: "monthly", reviewDate: TODAY, assessment: "healthy", scoreSnapshot: null, comments: "", actionRequired: false }));
    setUiState({ currentUserId: "USR-01" });
  });

  await test("each stage saves: registration with a blank legacy objective, leadership remarks", async () => {
    setUiState({ currentUserId: "USR-01" });
    const p0 = getDb().processes.find((p) => p.status === "active")!;
    // A process saved with an empty objective can still save its backup owner (only changed fields are sent).
    const db = getDb();
    db.processes = db.processes.map((p) => (p.id === p0.id ? { ...p, objective: "" } : p));
    const other = getDb().employees.find((e) => e.status === "active" && e.id !== p0.ownerId && e.id !== p0.backupOwnerId)!;
    await repo.saveGovernanceDetails(p0.id, { backupOwnerId: other.id });
    assert.equal(getDb().processes.find((x) => x.id === p0.id)!.backupOwnerId, other.id);
    await assert.rejects(repo.saveGovernanceDetails(p0.id, { objective: "abc" }), /objective/i);

    await assert.rejects(repo.addLeadershipNote(p0.id, "   "), /remark/i);
    await repo.addLeadershipNote(p0.id, "Approved extra approver");
    const notes = getDb().processes.find((x) => x.id === p0.id)!.leadershipNotes!;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].text, "Approved extra approver");
    const emp = getDb().users.find((u) => u.role === "employee" && u.employeeId && u.employeeId !== p0.reviewerId);
    if (emp) {
      setUiState({ currentUserId: emp.id });
      await assert.rejects(repo.addLeadershipNote(p0.id, "x"));
      setUiState({ currentUserId: "USR-01" });
    }
  });

  await test("process managers add plain columns; KPI targets stay Super Admin only", async () => {
    const p0 = getDb().processes.find((x) => x.status === "active")!;
    const owner = getDb().users.find((u) => u.employeeId === p0.ownerId && u.role !== "super_admin");
    if (!owner) return;
    setUiState({ currentUserId: owner.id });
    await repo.saveKpi(p0.id, { name: "Figma link", type: "text", target: "", unit: "", description: "" });
    await assert.rejects(repo.saveKpi(p0.id, { name: "Score", type: "number", target: "8", unit: "", description: "" }), /Super Admin/);
    const col = getDb().processes.find((x) => x.id === p0.id)!.kpis!.find((k) => k.name === "Figma link")!;
    await repo.removeKpi(p0.id, col.id);
    assert.ok(!getDb().processes.find((x) => x.id === p0.id)!.kpis!.some((k) => k.id === col.id));
    setUiState({ currentUserId: "USR-01" });
  });

  await test("anomaly flags: late rows, overdue actions, overdue review", async () => {
    setUiState({ currentUserId: "USR-01" });
    const p0 = getDb().processes.find((x) => x.status === "active")!;
    await repo.saveItem(p0.id, { title: "Late one", section: "", details: "", ownerId: null, eta: addDaysISO(TODAY, -3), status: "in_progress", values: {} });
    await repo.saveAction(p0.id, { title: "Old action", notes: "", ownerId: null, eta: addDaysISO(TODAY, -2), status: "open" });
    const p = getDb().processes.find((x) => x.id === p0.id)!;
    const s = processSignals({ ...p, reviews: [] , effectiveDate: addDaysISO(TODAY, -60) }, getDb().tasks, TODAY);
    assert.ok(s.anomalies.includes("items_late"));
    assert.ok(s.anomalies.includes("actions_overdue"));
    assert.ok(s.anomalies.includes("review_overdue"));
    const fresh = processSignals({ ...p, items: [], actions: [], reviews: [], effectiveDate: TODAY, status: "active" }, [], TODAY);
    assert.ok(!fresh.anomalies.includes("review_overdue") && !fresh.anomalies.includes("items_late"));
  });

  await test("Leadership Review is open to leadership roles only", () => {
    assert.equal(canAccessPath("senior_management", "/processes/leadership"), true);
    assert.equal(canAccessPath("department_head", "/processes/leadership"), true);
    assert.equal(canAccessPath("employee", "/processes/leadership"), false);
    assert.equal(canAccessPath("team_supervisor", "/processes/leadership"), false);
  });

  console.log(`\n${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

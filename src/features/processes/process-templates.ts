import type { KpiType } from "@/types";

/** A column a process can capture for each tracked item. With a target it is a KPI that feeds the item's health. */
export interface TemplateColumn {
  name: string;
  type: KpiType;
  target: string;
  unit: string;
  description: string;
}

export interface ProcessTemplate {
  key: string;
  label: string;
  /** What one row of the process is called, e.g. "Design", "Release". */
  itemLabel: string;
  hint: string;
  columns: TemplateColumn[];
}

const col = (name: string, type: KpiType, target = "", unit = "", description = ""): TemplateColumn => ({ name, type, target, unit, description });

/**
 * Every process — whatever it is about — tracks rows with the same standard fields.
 * Templates only suggest the extra columns that suit a kind of work; all of them can be changed.
 */
export const STANDARD_FIELDS: { name: string; hint: string }[] = [
  { name: "Name", hint: "What the row is" },
  { name: "Phase / Week", hint: "Group rows, e.g. Week 4 · Nov" },
  { name: "Description", hint: "Details or scope" },
  { name: "Owner", hint: "Who is accountable" },
  { name: "Status", hint: "Not started · In progress · Blocked · Done" },
  { name: "ETA", hint: "Due date — flags it when late" },
  { name: "Remarks", hint: "Latest note" },
];

export const PROCESS_TEMPLATES: ProcessTemplate[] = [
  {
    key: "general",
    label: "General",
    itemLabel: "Item",
    hint: "Any recurring work",
    columns: [col("Start date", "date"), col("Reference / Ticket ID", "text"), col("Completed on time", "yes_no", "yes")],
  },
  {
    key: "design",
    label: "Design",
    itemLabel: "Design",
    hint: "Design reviews & discussions",
    columns: [col("Discussion date", "date"), col("Jira / Figma ref", "text"), col("Review score", "number", "8", "pts", "Score given in the review (out of 10)"), col("Client approved", "yes_no", "yes"), col("Iterations", "number")],
  },
  {
    key: "development",
    label: "Development",
    itemLabel: "Story",
    hint: "Sprints, stories, code reviews",
    columns: [col("Ticket ID", "text"), col("Story points", "number", "", "pts"), col("Code review done", "yes_no", "yes"), col("Unit test coverage", "percent", "80")],
  },
  {
    key: "qa",
    label: "QA / Testing",
    itemLabel: "Test cycle",
    hint: "Test runs, defects, sign-off",
    columns: [col("Build / Release", "text"), col("Test cases executed", "number"), col("Pass rate", "percent", "95"), col("Defects found", "number"), col("QA sign-off", "yes_no", "yes")],
  },
  {
    key: "deployment",
    label: "Deployment",
    itemLabel: "Release",
    hint: "Releases & change management",
    columns: [col("Release date", "date"), col("Environment", "text"), col("Change ticket", "text"), col("Deployed successfully", "yes_no", "yes"), col("Rollback needed", "yes_no", "no")],
  },
  {
    key: "support",
    label: "Support / Ops",
    itemLabel: "Ticket",
    hint: "Tickets, incidents, SLAs",
    columns: [col("Reported on", "date"), col("Ticket ID", "text"), col("Resolution time", "number", "", "hrs"), col("SLA met", "yes_no", "yes"), col("Customer rating", "number", "4", "/5")],
  },
];

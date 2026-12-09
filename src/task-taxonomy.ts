/** Shared Web/Worker task taxonomy. API accepts all known types for legacy clients. */
export const DOMAINS = ["Software", "Marketing", "Sales", "Operations", "Other"] as const;
export const TASK_TYPES = [
  "General", "Bug", "Feature", "Improvement", "Request",
  "Research", "Planning", "Documentation",
  "Technical Debt", "Testing",
  "Campaign", "Content Creation", "Social Media", "SEO",
  "Outreach", "Lead Qualification", "Follow-up", "Proposal",
  "Procurement", "Maintenance", "Process", "Audit", "Administration",
] as const;
export type Domain = typeof DOMAINS[number];
export type TaskType = typeof TASK_TYPES[number];
const COMMON = ["General", "Request", "Improvement", "Research", "Planning", "Documentation"] as const;
const AREA_TYPES = {
  Software: ["Bug", "Feature", "Technical Debt", "Testing"],
  Marketing: ["Campaign", "Content Creation", "Social Media", "SEO"],
  Sales: ["Outreach", "Lead Qualification", "Follow-up", "Proposal"],
  Operations: ["Procurement", "Maintenance", "Process", "Audit"],
  Other: ["Administration"],
} as const satisfies Record<Domain, readonly TaskType[]>;

export function taskTypesForArea(domain: Domain): readonly TaskType[] {
  return [...COMMON, ...AREA_TYPES[domain]];
}

/** Retain shared choices; otherwise clear a stale domain-specific selection. */
export function taskTypeForArea(domain: Domain, current: TaskType): TaskType {
  return taskTypesForArea(domain).includes(current) ? current : "General";
}

/** Single source of truth for Gemini questions and UI gate hints. */
export const GATE_QUESTIONS = {
  contradictions: "Are any requirements contradictory?",
  actionability: "Can the assignee start the work?",
  scope: "Is it clear what is included and excluded?",
  granularity: "Is this a single, cohesive unit of work?",
  behavior: "Is it clear how the requested change should behave?",
  completion: "Is it clear how to determine whether the work is done?",
  outcome: "Is the intended result clear?",
  references: "Are all required references identifiable?",
  dependencies: "Are there unresolved dependencies?",
  clarity: "Is the task unambiguous?",
  feasibility: "Is there an explicit feasibility problem?",
} as const;

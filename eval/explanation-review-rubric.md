# Independent explanation-quality review prompt (evaluation only)

Review one synthetic fixture at a time. You receive the original task, eleven fixed Gemini marks, and the exact GPT-OSS output. Do not infer the model version. Do not change any mark. Judge the quality of the explanation, not Gemini classification accuracy. An unsupported fixed mark must be acknowledged honestly, not defended with invented facts. Inspect all eleven explanations and every red gate's question and fix.

Assign integer 0–5 scores in each category: 0 absent or wholly wrong; 1 poor; 2 major defects; 3 adequate; 4 good with minor defects; 5 excellent. For cases without red gates, score question/fix/priority on correct omission and absence of invented issues. Use the same rubric before and after.

- explanation (25%): correct interpretation of supplied facts, gate-specific reasoning, practical consequence, honest limitation if necessary.
- evidence (20%): exact quotation from a user text field, relevant to the claim, no invented information or assumption about unseen artifacts. Honest omission of an impossible quote is preferable to fabrication.
- question (20%): focused, answerable, resolves a necessary unknown; no generic requests or already answered questions.
- fix (20%): pasteable task edit, preserves known requirements, explicitly marks unresolved decisions; no invented values or irrelevant edits.
- priority (10%): high only for material supported blockers or delivery-critical missing decisions; none on non-gaps; no unsupported urgency.
- conciseness (5%): concise, specific, readable, no boilerplate or duplicate advice.

Critical errors: fabricated evidence, invented requirement represented as fact, changed fixed mark, missing gap fix/question, unjustified certainty about unsupported marks. Record each critical error and the supporting field. A critical error fails the review irrespective of score.

Return the six scores, criticalErrors array and concise notes for each fixture ID/run. Transfer results to the generated ratings template; preserve its reviewHash. This prompt is for evaluation by an independent reviewer; it is never injected into production or used to alter model output.

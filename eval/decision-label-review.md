# Decision fixture review — candidate labels, 8 December 2026

Reviewed all 100 pre-existing decision fixtures against the current homepage decision rubric, without inspecting model predictions or modifying task descriptions. Added the user-supplied Apollo task as fixture 101; subsequently added 15 fully annotated controls, for 116 total. This is an assistant review, not independent human-certified gold. Only explicit labels count; all other dimensions are unscored. Do not use any of these cases as production prompt examples.

## 27 sensitivity cases

| IDs | Review |
|---|---|
| 01–05 | Retain dark-mode paired controls: scope, activation and design locator are independently varied; other dimensions unscored. |
| 06–07 | Retain scope/completion pair: public vs signed-in access explicitly unresolved then resolved; materially different delivered outcomes. |
| 08 | Retain atomic label change: scope, actionability, completion clear; external reference N/A. |
| 09 | Retain survey scope/behavior clear: active customers specified, send time and layout explicitly delegated. |
| 10–11 | Retain reminder behavior pair: paid/unpaid handling and timing resolved only in second case. |
| 12–13 | Retain contradictions pair: today vs tomorrow conflict, then one deadline. |
| 14–15 | Retain actionability pair: invoice identity unknown, then ID and corrected quantity given. Identification/investigation could be a separate task; score requested correction only. |
| 16–17 | Retain granularity pair: unrelated database, hiring and translation objectives vs single translation. |
| 18–19 | Retain completion pair: unknown cleanliness condition vs zero exact duplicates. |
| 20–21 | Retain outcome pair: interview purpose explicitly undecided vs reason for cancellation. The activity itself is identifiable; the missing intended learning is the target label. |
| 22–23 | Retain dependencies pair: approval unavailable before print slot vs approval obtained. |
| 24–25 | Retain clarity pair: explicitly competing priority definitions vs one definition. |
| 26–27 | Retain feasibility pair: explicit hard file-size limit vs sufficient approved capacity. |

## 50 paired regression cases

| Pair | Review |
|---|---|
| 01 | Scope — archived accounts unresolved vs explicitly included. |
| 02 | Scope — assets undecided vs named assets and exclusions. |
| 03 | Scope — off-site stock unresolved vs explicitly excluded. |
| 04 | Behavior — expired invitation response undecided vs explicit rejection and link. |
| 05 | Behavior — routing algorithm undecided vs country assignment. |
| 06 | Behavior — fee approval rule undecided vs explicit supervisor approval. |
| 07 | Completion — duplicate definition unresolved vs explicit account ID rule and zero duplicates. |
| 08 | Completion — draft review vs approved deliverable undecided, then sign-off required. |
| 09 | Completion — pass criteria missing vs rated load for 30 minutes. |
| 10 | References — unnamed Figma artifact vs named attached specification and page. |
| 11 | References — unnamed price list vs named attached list and sheet. |
| 12 | References — unspecified checklist vs identifiable revision. |
| 13 | Contradictions — opted-in only vs include unsubscribed, then consistent exclusion. |
| 14 | Contradictions — incompatible shipment dates vs consistent date. |
| 15 | Actionability — no record ID or search criteria vs exact record ID and status. |
| 16 | Actionability — damaged unit cannot be identified vs exact asset tag. |
| 17 | Granularity — three unrelated initiatives vs one password-reset change. |
| 18 | Granularity — unrelated campaign, invoices and network tasks vs one campaign. |
| 19 | Outcome — learning/decision purpose explicitly undecided vs stated onboarding research objective. Activity alone is not the research outcome. |
| 20 | Outcome — review purpose explicitly unspecified vs identify most frequent pricing objection. |
| 21 | Dependencies — approval pending and unavailable in time vs granted. |
| 22 | Dependencies — migration owner unavailable vs completion confirmed. |
| 23 | Clarity — competing premium definitions vs explicit paid tier. |
| 24 | Feasibility — explicit impossible temperature constraint vs sufficient rated unit. |
| 25 | Behavior — Turkish activation choice unresolved vs explicit automatic notification. |

All 50 paired labels retained as candidate controls. They are intentionally straightforward and many contain explicit ambiguity cues; they do not establish performance on messy real-world tasks. Several overlap with sensitivity cases.

## 23 legacy golden cases

See `decision-golden-labels.json` for individual reviewed decisions and reasons. Legacy expected/allowed sets were created for a different review engine; their complement must not automatically be treated as a negative label. This benchmark now uses explicit partial labels only. In particular:
- Crash repair with sparse reproduction details does not automatically imply unclear desired behavior.
- A/B test winner is an identifiable objective; missing winning metric is primarily a completion issue.
- Large projects with related deliverables are not automatically unrelated work units under the current granularity rubric.
- Merely naming an approval or prerequisite does not prove it is blocked.
- Named attached artifacts can suffice; vague shared-folder references may be context-dependent.

The legacy file is unchanged to preserve other evaluation workflows.

## Fixture 101 — Apollo outreach

Verbatim user title and brief; only task metadata added (Request / Sales, empty criteria/context). Candidate labels and their rationales are stored alongside the fixture, outside task data. Completion gap is grounded in the missing mandatory second send in DoD; the ten-test/feedback objective vs operational acceptance is also worth clarifying. Behavior, references, dependencies and clarity remain unscored because their status depends on context. This is a text-analysis fixture, not authorization to execute the email campaign. No access code value is included.

## Limitations

116 IDs are not 116 independent observations. The original labels and revised labels are candidate annotations requiring user review. The new case is a user-authored task, not an independent holdout; no live provider results were used. Re-run baseline with the revised fixture set because expected-label coverage changed. The 10 explanation controls remain separate.

## Fixtures 102–116: complete decision vectors

Two clean and one faulty task in each of Software, Marketing, Sales, Operations and Other (finance/administration). All 165 new gate expectations are exact provider IDs, not coarse or omitted. Five clean tasks intentionally have all eleven gates applicable and OK; five have one or more legitimate N/A gates. Faulty tasks mix specific material defects with positive gates. Do not treat a low-confidence NEEDS REVIEW UI badge as a fourth expected model decision. Older coarse expectations preserve their original meaning as an array of acceptable provider labels [ok, not_applicable]. The task-level rationales for all 15 controls are stored alongside their fixtures, not sent to the provider. These are authored candidate controls, not live model results or independent human-certified labels.

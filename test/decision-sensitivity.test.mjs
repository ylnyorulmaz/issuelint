import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { buildDecisionPayload, callGeminiDecisions } from '../worker/decision.ts';

import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';

const darkMode = {
  title: 'Add dark mode',
  description: 'Users want dark mode on web and mobile. Follow the design from Figma and ship it in the next sprint.',
  type: 'Feature', domain: 'Software',
};
const activation = 'Always follow the device theme, including when it changes while the app is open.';
const design = 'Use the approved dark palette in the attached Theme Specification, section 3.';
const cases = [
  { ...darkMode, criteria: activation, expected: { behavior: 'clear', references: 'gap' } },
  { ...darkMode, references: design, expected: { behavior: 'gap', references: 'clear' } },
  {
    ...darkMode,
    expected: { scope: 'gap', behavior: 'gap', references: 'gap' },
  },
  {
    ...darkMode,
    scope: 'Include every screen on both platforms.',
    criteria: 'Always follow the device theme, including when it changes while the app is open.',
    references: 'Use the attached, approved Theme Specification, section 3.',
    expected: { scope: 'clear', behavior: 'clear', references: 'clear' },
  },
  // Paired controls: resolve only one dimension at a time.
  {
    ...darkMode,
    scope: 'Include every screen on web and mobile.',
    expected: { scope: 'clear', behavior: 'gap', references: 'gap' },
  },
  {
    title: 'Publish the product guide',
    description: 'Publish the approved product guide on the website by Friday. The owner has not chosen whether it should be public or restricted to signed-in users.',
    expected: { scope: 'gap', completion: 'gap' },
  },
  {
    title: 'Publish the product guide',
    description: 'Publish the approved product guide on the website by Friday. Make it accessible to the public without signing in.',
    expected: { scope: 'clear', completion: 'clear' },
  },
  {
    title: 'Change the button label',
    description: 'On the checkout page replace the button label Pay now with Complete purchase.',
    expected: { scope: 'clear', actionability: 'clear', completion: 'clear', references: 'not_applicable' },
  },
  {
    title: 'Send the customer survey',
    description: 'Send one survey email to active customers. The assignee may choose the send time and email layout.',
    expected: { scope: 'clear', behavior: 'clear' },
  },
  {
    title: 'Send renewal reminders',
    description: 'Email a reminder to subscribers scheduled to renew next month. Both paid and unpaid subscribers appear on the renewal list.',
    expected: { behavior: 'gap' },
  },
  {
    title: 'Send renewal reminders',
    description: 'Email a reminder to subscribers scheduled to renew next month. Both paid and unpaid subscribers appear on the renewal list.',
    context: 'Send once, seven days before renewal, and exclude subscribers who have already paid.',
    expected: { behavior: 'clear' },
  },
];

// Each pair changes one material fact. Only explicitly labelled dimensions are scored.
const pairs = [
  ['contradictions', 'Send the newsletter', 'Send it today. Do not send it until tomorrow.', 'Send it tomorrow after the scheduled review.'],
  ['actionability', 'Correct an invoice', 'Correct the wrongly billed invoice. We have 30 candidates and do not know which one.', 'On invoice 123, replace the billed quantity of 30 with the confirmed quantity of 3.'],
  ['granularity', 'Quarterly work', 'Migrate the payments database, hire a receptionist and translate the employee handbook.', 'Translate the employee handbook into French.'],
  ['completion', 'Clean the import', 'Remove enough records to call the import clean. The team has not decided which records count as clean.', 'Remove exact duplicate rows. Finish when no exact duplicates remain.'],
  ['outcome', 'Run customer interviews', 'Run interviews. The sponsor has not decided what question the interviews should answer.', 'Interview churned customers to identify their main reason for cancellation.'],
  ['dependencies', 'Print the brochure', 'Printing requires legal approval. Legal cannot review before the print slot, and no substitute approver is assigned.', 'Legal has approved the final file and the printer has confirmed the print slot.'],
  ['clarity', 'Change the queue order', 'Put priority customers first. Two incompatible priority definitions are used here and neither is specified.', 'Serve paid priority-tier customers first, then all other customers in arrival order.'],
  ['feasibility', 'Export the archive', 'Keep every byte of this incompressible 2 GB archive in one file on a target with a hard 1 GB file limit. Splitting is forbidden.', 'Copy this 2 GB archive to the approved drive with a 4 GB per-file limit.'],
];
for (const [dimension, title, ambiguous, resolved] of pairs) {
  cases.push({ title, description: ambiguous, expected: { [dimension]: 'gap' } });
  cases.push({ title, description: resolved, expected: { [dimension]: 'clear' } });
}

test('all eleven questions use explicit OK / NOT OK / N/A criteria', () => {
  const payload = buildDecisionPayload(darkMode);
  for (const dimension of REVIEW_DIMENSIONS) {
    const q = payload.questions[dimension];
    assert.match(q.instructions, /Match the criteria, not yes\/no polarity/);
    assert.deepEqual(Object.keys(q.criteria), ['ok', 'not_ok', 'not_applicable']);
  }
});

test('every gate has both a material gap and a sufficient control', () => {
  for (const dimension of REVIEW_DIMENSIONS) {
    const values = cases.map(c => c.expected[dimension]);
    assert.ok(values.includes('gap') && values.includes('clear'), dimension);
  }
});

const observations = [];
after(() => {
  if (observations.length) {
    const missed = observations.filter(o => o.expected === 'gap' && o.actual !== 'gap');
    const falseAlarms = observations.filter(o => o.expected !== 'gap' && o.actual === 'gap');
    console.log(JSON.stringify({ scored: observations.length, missed, falseAlarms }));
  }
});

for (const [index, { expected, ...fields }] of cases.entries()) {
  const task = { type: 'Request', domain: 'Other', criteria: '', context: '', ...fields };
  test('sensitivity fixture ' + index + ' sends only task facts to Gemini', () => {
    const payload = buildDecisionPayload(task);
    assert.deepEqual(JSON.parse(payload.input).task, task);
    assert.ok(!payload.input.includes('"expected"'));
    for (const [dimension, assessment] of Object.entries(expected))
      assert.ok(Object.hasOwn(payload.questions[dimension].criteria, assessment==='clear'?'ok':assessment==='gap'?'not_ok':assessment));
  });

  test('live sensitivity case ' + index + ' — ' + task.title, {
    skip: process.env.ISSUELINT_LIVE_SENSITIVITY !== '1',
  }, async () => {
    const result = await callGeminiDecisions(task, process.env.GEMINI_API_KEY);
    const scored = Object.entries(expected).map(([dimension, label]) => ({
      index, dimension, expected: label, actual: result.gates.find(g => g.dimension === dimension)?.assessment,
    }));
    observations.push(...scored);
    assert.deepEqual(scored.filter(o => o.actual !== o.expected), []);
  });
}

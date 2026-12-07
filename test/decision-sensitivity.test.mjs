import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDecisionPayload, callGeminiDecisions } from '../worker/decision.ts';

const cases = [
  {
    title: 'Add dark mode',
    description: 'Users want dark mode on web and mobile. Follow the design from Figma and ship it in the next sprint.',
    expected: { scope: 'gap', behavior: 'gap', references: 'gap' },
  },
  {
    title: 'Add dark mode',
    description: 'Users want dark mode on web and mobile. Follow the design from Figma and ship it in the next sprint.',
    scope: 'Include every screen on both platforms.',
    criteria: 'Always follow the device theme, including when it changes while the app is open.',
    references: 'Use the attached, approved Theme Specification, section 3.',
    expected: { scope: 'clear', behavior: 'clear', references: 'clear' },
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

for (const [index, { expected, ...fields }] of cases.entries()) {
  const task = { type: 'Request', domain: 'Other', criteria: '', context: '', ...fields };
  test('sensitivity fixture ' + index + ' sends only task facts to Gemini', () => {
    const payload = buildDecisionPayload(task);
    assert.deepEqual(JSON.parse(payload.input).task, task);
    assert.ok(!payload.input.includes('"expected"'));
    for (const [dimension, assessment] of Object.entries(expected))
      assert.ok(Object.hasOwn(payload.questions[dimension].criteria, assessment));
  });

  test('live sensitivity case ' + index + ' — ' + task.title, {
    skip: process.env.ISSUELINT_LIVE_SENSITIVITY !== '1',
  }, async () => {
    const result = await callGeminiDecisions(task, process.env.GEMINI_API_KEY);
    for (const [dimension, assessment] of Object.entries(expected))
      assert.equal(result.gates.find(gate => gate.dimension === dimension)?.assessment,
        assessment, dimension);
  });
}

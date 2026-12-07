import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { buildDecisionPayload, callGeminiDecisions } from '../worker/decision.ts';

import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';

import { sensitivityCases, darkMode } from '../eval/decision-sensitivity.mjs';
import { toProviderGate } from '../scripts/decision-quality-metrics.mjs';
const cases = sensitivityCases;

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
    assert.ok(values.includes('not_ok') && values.includes('ok'), dimension);
  }
});

const observations = [];
after(() => {
  if (observations.length) {
    const missed = observations.filter(o => o.expected === 'not_ok' && o.actual !== 'not_ok');
    const falseAlarms = observations.filter(o => o.expected !== 'not_ok' && o.actual === 'not_ok');
    console.log(JSON.stringify({ scored: observations.length, missed, falseAlarms }));
  }
});

for (const [index, { expected, task }] of cases.entries()) {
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
    const scored = Object.entries(expected).map(([dimension, label]) => ({
      index, dimension, expected: label, actual: result.gates.map(toProviderGate).find(g => g.dimension === dimension)?.assessment,
    }));
    observations.push(...scored);
    assert.deepEqual(scored.filter(o => o.actual !== o.expected), []);
  });
}

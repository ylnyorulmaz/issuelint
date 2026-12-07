import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';

const gates = REVIEW_DIMENSIONS.map(d => d === 'behavior' ? 'gap' : 'clear');
const notes = Object.fromEntries(REVIEW_DIMENSIONS.map(d => [d, 'Test explanation for ' + d]));
function send(env, body = { exampleId: 'software' }, choices = gates) {
  return worker.fetch(new Request('https://example.org/api/explain-scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Scan-Assessments': choices.join(',') },
    body: JSON.stringify(body),
  }), { ANALYZE_ENABLED: 'true', PREVIEW_TOKEN: 'private-test-secret-at-least-24-characters', ...env });
}
test('explanation uses the canonical preset and fixed assessments without Gemini', async () => {
  let calls = 0;
  const AI = { async run(_model, request) {
    calls++;
    const input = JSON.parse(request.messages[1].content);
    assert.equal(input.task.title, 'Add dark mode');
    assert.deepEqual(input.gates.map(g => g.assessment), gates);
    assert.ok(input.gates.every(g => g.question && g.criterion));
    assert.match(input.gates.find(g => g.dimension === 'granularity').question, /cohesive/);
    return {response: Object.fromEntries(input.gates.map(g => [g.dimension, {
      reason: g.assessment + ' – ' + notes[g.dimension], evidence: g.dimension === 'scope' ? 'invented quotation' : 'Add dark mode',
      question: 'How should the theme activate?', fix: 'Specify the activation rule.', priority: 'normal'
    }]))};
  }};
  const res = await send({AI});
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.deepEqual(result.explanations, notes);
  assert.equal(result.details.scope.evidence, '');
  assert.equal(result.details.scope.fix, '');
  assert.equal(result.details.behavior.evidence, 'Add dark mode');
  assert.equal(result.details.behavior.fix, 'Specify the activation rule.');
  assert.equal(calls, 1);
});
test('invalid assessments and modified public presets cannot trigger an explanation', async () => {
  const AI = { async run() { assert.fail('unexpected model call'); } };
  assert.equal((await send({AI}, { exampleId:'software', title:'other' })).status, 401);
  assert.equal((await send({AI}, undefined, ['clear'])).status, 422);
  assert.equal((await send({AI}, undefined, gates.map(() => 'invalid'))).status, 422);
  assert.equal((await send({AI:{run:async () => ({response:{}})}})).status, 502);
});

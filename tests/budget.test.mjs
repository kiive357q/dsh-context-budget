import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { analyzeTranscript, estimateTokens } from '../src/estimator.mjs';
import { apply } from '../src/index.mjs';

test('CJK/code-aware estimator differentiates CJK, English prose, and code density accurately', () => {
  assert.equal(estimateTokens(''), 0);
  const en = estimateTokens('Hello world this is a standard English sentence for testing.');
  const zh = estimateTokens('这是一段用于测试上下文窗口长度估算准确度的中文自然语言句子。');
  const code = estimateTokens('const fn = (a, b) => ({ sum: a + b, ok: [1, 2, 3].map(x => x * 2) });');
  assert.ok(en > 10 && en < 30);
  assert.ok(zh > 15 && zh < 35);
  assert.ok(code > 20 && code < 45);
});

test('analyzeTranscript categorizes buckets, computes cost, and flags compaction thresholds', () => {
  const small = analyzeTranscript([
    { event: { type: 'user/message', data: { content: 'Inspect server.js' } } },
    { event: { type: 'tool/result', data: { output: 'x'.repeat(2000) } } },
    { event: { type: 'assistant/message', data: { content: 'Found 2 issues.' } } },
  ], 'deepseek-chat');
  assert.equal(small.health, 'healthy');
  assert.ok(small.buckets.tool > small.buckets.user);
  assert.ok(small.estimatedCostUsd >= 0);

  const huge = analyzeTranscript([
    { event: { type: 'tool/result', data: { output: 'a'.repeat(55000) } } },
  ], 'local-free');
  assert.equal(huge.health, 'critical');
  assert.equal(huge.estimatedCostUsd, 0);
  assert.ok(huge.advice.includes('/compact'));
});

test('host plugin serves /context-budget-api and registers /budget & /models-cost commands', async () => {
  let route;
  const cmds = new Map();
  const ctx = {
    webServer: { register: (r) => { route = r; return () => {}; } },
    effect: (fn) => fn(),
    inject: (_deps, fn) => fn({
      commands: { register: (c) => { cmds.set(c.name, c); return () => {}; } },
      effect: (f) => f(),
    }),
  };
  await apply(ctx);

  const out1 = await cmds.get('budget').handler({ rawInput: 'claude-sonnet Summarize this architecture carefully.' });
  assert.equal(out1.kind, 'success');
  assert.ok(out1.text.includes('Claude Sonnet'));

  const out2 = await cmds.get('models-cost').handler();
  assert.equal(out2.kind, 'success');
  assert.ok(out2.text.includes('deepseek-chat'));

  let status, body;
  const req = Readable.from([Buffer.from(JSON.stringify({ modelId: 'deepseek-chat', text: '测试估算接口' }))]);
  req.method = 'POST';
  req.url = '/context-budget-api/estimate';
  await route.handler(req, { writeHead: (c) => { status = c; }, end: (v) => { body = JSON.parse(v); } });
  assert.equal(status, 200);
  assert.ok(body.tokens > 0);
});

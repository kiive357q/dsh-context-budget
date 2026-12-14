import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  analyzeTranscript,
  buildSparklinePath,
  estimateTokens,
  validateCustomProfile,
} from '../src/estimator.mjs';
import { scanDirectoryTokens } from '../src/dir-scanner.mjs';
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

test('analyzeTranscript tracks growthCurve, SVG sparkline, custom pricing, and compaction thresholds', () => {
  const small = analyzeTranscript([
    { event: { type: 'user/message', data: { content: 'Inspect server.js' } } },
    { event: { type: 'tool/result', data: { output: 'x'.repeat(2000) } } },
    { event: { type: 'assistant/message', data: { content: 'Found 2 issues.' } } },
  ], 'deepseek-chat');
  assert.equal(small.health, 'healthy');
  assert.ok(small.buckets.tool > small.buckets.user);
  assert.equal(small.growthCurve.length, 3);
  assert.equal(small.growthCurve[2].cumulative, small.totalTokens);

  const spark = buildSparklinePath(small.growthCurve, 260, 52);
  assert.ok(spark.line.startsWith('M'));
  assert.ok(spark.area.endsWith('Z'));

  const huge = analyzeTranscript([
    { event: { type: 'tool/result', data: { output: 'a'.repeat(55000) } } },
  ], 'local-free');
  assert.equal(huge.health, 'critical');
  assert.equal(huge.estimatedCostUsd, 0);
  assert.ok(huge.advice.includes('/compact'));

  const custom = validateCustomProfile({
    id: 'my-qwen-local',
    label: 'My Qwen 32B',
    contextWindow: 32768,
    inputPer1M: 0.1,
    outputPer1M: 0.2,
  });
  const withCustom = analyzeTranscript(
    [{ event: { type: 'user/message', data: { content: 'hello world' } } }],
    'my-qwen-local',
    [custom],
  );
  assert.equal(withCustom.profile.contextWindow, 32768);
});

test('scanDirectoryTokens skips node_modules & binary files and ranks largest token consumers', async () => {
  await mkdir('.cache', { recursive: true });
  const dir = await mkdtemp(resolve('.cache/dir-scan-'));
  await mkdir(join(dir, 'node_modules/pkg'), { recursive: true });
  await mkdir(join(dir, 'src'), { recursive: true });

  await writeFile(join(dir, 'src/big.js'), 'export const data = ' + JSON.stringify('hello '.repeat(600)) + ';\n', 'utf8');
  await writeFile(join(dir, 'src/small.md'), '# Short doc\n', 'utf8');
  await writeFile(join(dir, 'node_modules/pkg/ignored.js'), 'x'.repeat(10000), 'utf8');
  await writeFile(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

  const res = await scanDirectoryTokens(dir, { modelId: 'deepseek-chat' });
  assert.equal(res.ok, true);
  assert.equal(res.scannedFiles, 2);
  assert.equal(res.skippedFiles, 1); // logo.png skipped; node_modules pruned
  assert.equal(res.topFiles[0].path, 'src/big.js');
  assert.ok(res.topFiles[0].tokens > res.topFiles[1].tokens);
});

test('host plugin serves /scan-dir, custom /profiles CRUD, and /dir-tokens slash command', async () => {
  await mkdir('.cache', { recursive: true });
  const home = await mkdtemp(resolve('.cache/cb-home-'));
  const work = await mkdtemp(resolve('.cache/cb-work-'));
  await writeFile(join(work, 'main.py'), 'def run():\n    return "中文与代码混合测试" * 20\n', 'utf8');

  const prevHome = process.env.DSH_HOME;
  const prevCwd = process.env.DSH_BUDGET_CWD;
  process.env.DSH_HOME = home;
  process.env.DSH_BUDGET_CWD = work;

  const callRoute = async (route, method, url, payload) => {
    const req = payload !== undefined
      ? Readable.from([Buffer.from(JSON.stringify(payload))])
      : Readable.from([]);
    req.method = method;
    req.url = url;
    let status = 0;
    let body = null;
    await route.handler(req, { writeHead: (c) => { status = c; }, end: (v) => { body = JSON.parse(v); } });
    return { status, body };
  };

  try {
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

    // Add custom model profile via API
    const added = await callRoute(route, 'POST', '/context-budget-api/profiles', {
      id: 'deepseek-v3-custom',
      label: 'DeepSeek Custom',
      contextWindow: 65536,
      inputPer1M: 0.14,
      outputPer1M: 0.28,
    });
    assert.equal(added.status, 200);
    assert.ok(added.body.profiles.some((p) => p.id === 'deepseek-v3-custom'));

    // Scan folder via API & /dir-tokens command
    const scanned = await callRoute(route, 'POST', '/context-budget-api/scan-dir', {
      path: work,
      modelId: 'deepseek-v3-custom',
    });
    assert.equal(scanned.status, 200);
    assert.equal(scanned.body.scannedFiles, 1);
    assert.equal(scanned.body.topFiles[0].path, 'main.py');

    const cmdDir = await cmds.get('dir-tokens').handler({ rawInput: `${work} deepseek-v3-custom` });
    assert.equal(cmdDir.kind, 'success');
    assert.ok(cmdDir.text.includes('main.py'));

    // Delete custom profile
    const del = await callRoute(route, 'DELETE', '/context-budget-api/profiles?id=deepseek-v3-custom');
    assert.equal(del.status, 200);
    assert.equal(del.body.deleted, 'deepseek-v3-custom');
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    if (prevCwd === undefined) delete process.env.DSH_BUDGET_CWD;
    else process.env.DSH_BUDGET_CWD = prevCwd;
  }
});

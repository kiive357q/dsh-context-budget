import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, symlink, link } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { scanDirectoryTokens as scan } from '../src/dir-scanner.mjs';
import { estimateTokens } from '../src/estimator.mjs';
import { apply } from 'dsh-context-budget';

await mkdir('.cache', { recursive: true });
const sandbox = await mkdtemp(resolve('.cache/scan-'));
const allowedRoot = join(sandbox, '范围 A');
const outside = join(sandbox, '范围 AB');
const child = '子 目录';
const deep = join(allowedRoot, child, 'deep');
await mkdir(deep, { recursive: true });
await mkdir(outside);
await writeFile(join(outside, 'external'), 'external');
const text = '你好 🌱 hello';
await writeFile(join(deep, '例 子.md'), '\ufeff' + text);

test('UTF-8, BOM, ignored trees, binary content, malformed bytes and oversize', async () => {
  for (const name of ['.git', 'Node_Modules', '.venv']) {
    await mkdir(join(allowedRoot, name));
    await writeFile(join(allowedRoot, name, 'ignored'), 'ignored');
  }
  await writeFile(join(allowedRoot, 'late'), 'a'.repeat(5000) + '\0');
  await writeFile(join(allowedRoot, 'bad'), Buffer.from([0xff]));
  await writeFile(join(allowedRoot, 'image.PNG'), 'ignored');
  await writeFile(join(allowedRoot, 'large'), Buffer.alloc(524289));
  const r = await scan(allowedRoot);
  assert.deepEqual(r.skipped, { ignored: 3, link: 0, special: 0, oversized: 1, encoding: 1, binary: 2 });
  assert.equal(r.errors, 0);
  assert.equal(r.skippedFiles, 4);
  assert.equal(r.totalBytes, Buffer.byteLength(text) + 3);
  assert.equal(r.bytesRead, r.totalBytes + 5002);
  assert.equal(r.totalChars, text.length);
  assert.equal(r.totalTokens, estimateTokens(text));
  assert.deepEqual(r.topFiles.map(f => f.path), [child + '/deep/例 子.md']);
});

test('bounded reads, file count, cancellation and deadline', async () => {
  const dir = join(sandbox, 'limits');
  await mkdir(dir);
  for (const name of ['a', 'b']) await writeFile(join(dir, name), 'abc');
  for (const opts of [{ maxFiles: 1 }, { maxTotalBytes: 3 }]) {
    const r = await scan(dir, opts);
    assert.equal(r.stopReason, Object.keys(opts)[0]);
    assert.equal(r.bytesRead, 3);
    assert.equal(r.scannedFiles, 1);
  }
  assert.equal((await scan(dir, { maxFileBytes: 2 })).bytesRead, 0);
  assert.equal((await scan(dir, { signal: AbortSignal.abort() })).stopReason, 'cancelled');
  const pending = scan(dir, { timeoutMs: 1 });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  assert.equal((await pending).stopReason, 'timeout');
  await assert.rejects(scan(dir, { maxFiles: -1 }));
});

test('links, loops, hardlinks and unsafe requests', async () => {
  await symlink(allowedRoot, join(deep, 'loop'), 'junction');
  await symlink(outside, join(allowedRoot, 'escape'), 'junction');
  await link(join(outside, 'external'), join(allowedRoot, 'alias'));
  const r = await scan('.', { allowedRoot });
  assert.equal(r.skipped.link, 3);
  assert.equal(r.scannedFiles, 1);
  assert.equal(r.truncated, false);
  for (const path of [outside, 'escape', '../other', '.git', child + '/deep/loop', null, '\0']) {
    await assert.rejects(scan(path, { allowedRoot }));
  }
  if (process.platform === 'win32') {
    for (const path of ['C:relative', '\\\\server\\share', 'file:stream', '.. ']) {
      await assert.rejects(scan(path, { allowedRoot }));
    }
  }
});

test('packaged plugin via loopback HTTP and registered slash handler', async t => {
  process.env.DSH_HOME = sandbox;
  process.env.DSH_BUDGET_CWD = allowedRoot;
  let route;
  const commands = new Map();
  const ctx = {
    effect: fn => fn(),
    webServer: { register: r => { route = r; } },
    commands: { register: c => commands.set(c.name, c) },
    inject: (_, fn) => fn(ctx),
  };
  await apply(ctx);
  const server = createServer(route.handler);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const post = body => fetch('http://127.0.0.1:' + server.address().port + route.path + '/scan-dir', {
    method: 'POST', body: JSON.stringify(body),
  });
  const r = await (await post({ path: child })).json();
  assert.equal(r.topFiles[0].path, 'deep/例 子.md');
  assert.equal((await (await post({ maxTotalBytes: 1, path: child })).json()).stopReason, 'maxTotalBytes');
  assert.equal((await post({ path: outside, allowedRoot: outside })).status, 400);
  const cmd = commands.get('dir-tokens');
  assert.match((await cmd.handler({ rawInput: '"' + child + '" deepseek-chat' })).text, /例 子/);
  assert.equal((await cmd.handler({ rawInput: outside })).kind, 'error');
});

test('file symlink to external data', async t => {
  const dir = join(sandbox, 'links');
  await mkdir(dir);
  try {
    await symlink(join(outside, 'external'), join(dir, 'file'), 'file');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Symlink privilege unavailable');
    throw error;
  }
  const r = await scan(dir);
  assert.equal(r.skipped.link, 1);
  assert.equal(r.bytesRead, 0);
});

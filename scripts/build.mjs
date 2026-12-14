import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');
const require = createRequire(process.env.ESBUILD_RESOLVE_FROM || join(root, 'package.json'));
const { build } = require('esbuild');
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));

await mkdir(join(root, 'lib'), { recursive: true });
await build({
  entryPoints: [join(root, 'src/index.mjs')],
  outfile: join(root, 'lib/index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['node:*'],
  sourcemap: true,
});

const css = await readFile(join(root, 'src/budget.css'), 'utf8');
await build({
  entryPoints: [join(root, 'src/client.jsx')],
  outfile: join(root, 'lib/client.js'),
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'chrome130',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  define: { 'process.env.NODE_ENV': '"production"', '__CB_CSS__': JSON.stringify(css) },
  banner: { js: `window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory:(require)=>{var module={exports:{}};var exports=module.exports;` },
  footer: { js: 'return module.exports;}});' },
  sourcemap: true,
});

await writeFile(
  join(root, 'lib/build-info.json'),
  JSON.stringify({ package: pkg.name, version: pkg.version, dsh: pkg.engines?.dsh ?? null, built: new Date().toISOString() }, null, 2),
);
console.log(`Built ${pkg.name}@${pkg.version}`);

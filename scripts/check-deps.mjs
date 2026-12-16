// Guards against dependency drift that already bit us once: a merge left web on react 19.3.1 and react-dom
// 19.3.0, which splits React into two copies (broken hooks, failing tests). Run by `npm run check`.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const pkg = (p) => JSON.parse(readFileSync(join(root, p, 'package.json'), 'utf8'));
const problems = [];

const web = pkg('apps/web').dependencies;
const mobile = pkg('apps/mobile').dependencies;
for (const name of ['react', 'react-dom']) {
  if (name === 'react-dom' && !mobile[name]) continue;
  if (mobile[name] && web[name] !== mobile[name]) problems.push(`${name}: web ${web[name]} vs mobile ${mobile[name]} (must match exactly)`);
}
if (web.react !== web['react-dom']) problems.push(`web react ${web.react} and react-dom ${web['react-dom']} must be the same version`);
if (!/^\d+\.\d+\.\d+$/.test(web.react)) problems.push(`web react must be pinned exactly, got ${web.react}`);

// No nested copies of React inside workspaces (they would shadow the root copy).
for (const ws of ['apps/web', 'apps/mobile', 'packages/shared']) {
  for (const name of ['react', 'react-dom']) {
    if (existsSync(join(root, ws, 'node_modules', name))) problems.push(`${ws}/node_modules/${name} exists: duplicate React copy`);
  }
}
const installed = (n) => (existsSync(join(root, 'node_modules', n, 'package.json')) ? pkg(`node_modules/${n}`).version : null);
if (installed('react') && installed('react-dom') && installed('react') !== installed('react-dom')) {
  problems.push(`installed react ${installed('react')} != react-dom ${installed('react-dom')}`);
}

if (problems.length) {
  console.error('Dependency check failed:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log('dependency check ok');

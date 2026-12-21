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


// Hosting config (vercel.json): the single-page-app rewrite, the build output and the security headers must stay.
try {
  const v = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  const csp = (v.headers ?? []).flatMap((h) => h.headers ?? []).find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
  const keys = new Set((v.headers ?? []).flatMap((h) => (h.headers ?? []).map((x) => x.key)));
  if (v.outputDirectory !== 'apps/web/dist') problems.push('vercel.json: outputDirectory must be apps/web/dist');
  if (!(v.rewrites ?? []).some((r) => r.destination === '/index.html')) problems.push('vercel.json: the single-page-app rewrite to /index.html is missing');
  if (!/npm run build -w @arna\/web/.test(v.buildCommand ?? '')) problems.push('vercel.json: buildCommand must build @arna/web');
  for (const k of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Strict-Transport-Security', 'Permissions-Policy']) {
    if (!keys.has(k)) problems.push(`vercel.json: header ${k} is missing`);
  }
  if (!csp.includes("default-src 'self'") || !csp.includes('https://*.supabase.co') || /unsafe-eval/.test(csp) || /script-src[^;]*unsafe-inline/.test(csp)) {
    problems.push('vercel.json: Content-Security-Policy must keep default-src self, allow *.supabase.co, and allow no unsafe-eval or inline scripts');
  }
} catch (e) {
  problems.push(`vercel.json cannot be read: ${e.message}`);
}

if (problems.length) {
  console.error('Dependency check failed:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log('dependency check ok');

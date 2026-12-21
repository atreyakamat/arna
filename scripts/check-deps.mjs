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


// Hosting (Cloudflare Pages): apps/web/public/_headers must keep the security headers and a safe CSP,
// and a missing file under /assets must give a real 404 (assets/404.html), not the app.
try {
  const h = readFileSync(join(root, 'apps/web/public/_headers'), 'utf8');
  for (const k of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Strict-Transport-Security', 'Permissions-Policy', 'Content-Security-Policy']) {
    if (!new RegExp(`^\\s+${k}:`, 'm').test(h)) problems.push(`_headers: header ${k} is missing`);
  }
  const csp = /^\s+Content-Security-Policy:(.*)$/m.exec(h)?.[1] ?? '';
  if (!csp.includes("default-src 'self'") || !csp.includes('https://*.supabase.co') || /unsafe-eval/.test(csp) || /script-src[^;]*unsafe-inline/.test(csp)) {
    problems.push('_headers: Content-Security-Policy must keep default-src self, allow *.supabase.co, and allow no unsafe-eval or inline scripts');
  }
  if (h.split('\n').some((l) => l.length > 2000)) problems.push('_headers: a line is longer than 2000 characters (Cloudflare ignores it)');
  if ((h.match(/^\S/gm) ?? []).filter((l) => l !== '#').length > 100) problems.push('_headers: more than 100 rules');
  if (!existsSync(join(root, 'apps/web/public/assets/404.html'))) problems.push('apps/web/public/assets/404.html is missing');
} catch (e) {
  problems.push(`_headers cannot be read: ${e.message}`);
}

if (problems.length) {
  console.error('Dependency check failed:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log('dependency check ok');

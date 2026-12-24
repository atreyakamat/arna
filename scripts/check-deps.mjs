// Guards against dependency drift that already bit us once: a merge left web on react 19.3.1 and react-dom
// 19.3.0, which splits React into two copies (broken hooks, failing tests). Run by `npm run check`.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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


// In-app updates carry JavaScript and pictures only. An installed APK takes an update when both have the same app
// version (runtimeVersion "appVersion"), so any native change must come with a new version and a new APK.
{
  const { expo } = JSON.parse(readFileSync(join(root, 'apps/mobile/app.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages;
  const native = Object.keys(mobile)
    .filter((n) => /^(expo|react-native)($|-)|^@(expo|react-native)/.test(n) || n === 'react')
    .sort((a, b) => a.localeCompare(b))
    .map((n) => {
      const entry = lock[`apps/mobile/node_modules/${n}`] ?? lock[`node_modules/${n}`];
      return `${n}@${entry?.version}`;
    });
  const config = [expo.plugins, expo.android, expo.ios, expo.icon, expo.splash, expo.scheme, expo.orientation];
  const now = { version: expo.version, hash: createHash('sha256').update(JSON.stringify([native, config])).digest('hex') };
  const file = join(root, 'apps/mobile/native-lock.json');
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (process.argv.includes('--update-native')) {
    if (saved && saved.hash !== now.hash && saved.version === now.version) problems.push('native code changed: raise "version" in apps/mobile/app.json first');
    else writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
  } else if (saved?.hash !== now.hash || saved?.version !== now.version) {
    problems.push('the app version or its native code changed: raise "version" in apps/mobile/app.json if native code changed, run `node scripts/check-deps.mjs --update-native`, and build a new APK');
  }
}

// Hosting (Cloudflare Workers, static assets): apps/web/public/_headers must keep the security
// headers and a safe CSP (Workers reads _headers from the assets directory, same as Pages did).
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
} catch (e) {
  problems.push(`_headers cannot be read: ${e.message}`);
}

// wrangler.jsonc must point Workers at the built SPA with SPA fallback routing, or the dashboard's
// default Workers project (which is what "Workers & Pages → Create" now makes, not classic Pages)
// has nothing to deploy and serves a Cloudflare error page instead of the app.
try {
  const w = JSON.parse(readFileSync(join(root, 'wrangler.jsonc'), 'utf8').replace(/\/\/.*$/gm, ''));
  if (!w.name) problems.push('wrangler.jsonc: name is missing');
  if (!w.compatibility_date) problems.push('wrangler.jsonc: compatibility_date is missing');
  if (w.assets?.directory !== './apps/web/dist') problems.push('wrangler.jsonc: assets.directory must be ./apps/web/dist');
  if (w.assets?.not_found_handling !== 'single-page-application') problems.push('wrangler.jsonc: assets.not_found_handling must be single-page-application (for client-side routing)');
} catch (e) {
  problems.push(`wrangler.jsonc cannot be read: ${e.message}`);
}

if (problems.length) {
  console.error('Dependency check failed:\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log('dependency check ok');

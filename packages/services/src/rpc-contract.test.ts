/// <reference types="node" />
// Contract test: every RPC the Supabase adapter calls must exist in the migrations, with exactly the
// parameter names it sends (and every parameter without a default must be sent). A rename in SQL or in
// the adapter fails here instead of at runtime on a phone.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const migrationsDir = join(root, 'supabase', 'migrations');

interface Param { name: string; required: boolean }

/** Latest definition of each public function, parsed from the migrations in file order. */
function loadFunctions(): Map<string, Param[]> {
  const out = new Map<string, Param[]>();
  for (const f of readdirSync(migrationsDir).filter((x) => x.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(migrationsDir, f), 'utf8').replace(/--.*$/gm, '');
    const re = /create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(sql))) {
      let depth = 1, i = re.lastIndex;
      while (i < sql.length && depth > 0) { if (sql[i] === '(') depth++; else if (sql[i] === ')') depth--; i++; }
      const body = sql.slice(re.lastIndex, i - 1);
      const params: Param[] = [];
      let d = 0, cur = '';
      const parts: string[] = [];
      for (const ch of body) {
        if (ch === '(') d++;
        if (ch === ')') d--;
        if (ch === ',' && d === 0) { parts.push(cur); cur = ''; } else cur += ch;
      }
      if (cur.trim()) parts.push(cur);
      for (const p of parts) {
        const t = p.trim().replace(/^(in|inout)\s+/i, '');
        params.push({ name: t.split(/\s+/)[0]!, required: !/\sdefault\s|\s=\s/i.test(t) });
      }
      out.set(m[1]!, params);
    }
  }
  return out;
}

/** Every client.rpc('name', { p_a: ..., p_b: ... }) in the adapter. */
function loadCalls(): { name: string; args: string[] }[] {
  const src = readFileSync(join(__dirname, 'supabase.ts'), 'utf8');
  const calls: { name: string; args: string[] }[] = [];
  const re = /\.rpc\(\s*'(\w+)'\s*(?:,\s*\{([^}]*)\})?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const args = [...(m[2] ?? '').matchAll(/\b(p_\w+)\s*:/g)].map((x) => x[1]!);
    calls.push({ name: m[1]!, args });
  }
  return calls;
}

describe('Supabase adapter ↔ SQL function contract', () => {
  const fns = loadFunctions();
  const calls = loadCalls();

  it('finds the adapter RPC calls (guards the parser itself)', () => {
    expect(calls.length).toBeGreaterThanOrEqual(10);
    expect(fns.size).toBeGreaterThanOrEqual(15);
  });

  for (const c of calls) {
    it(`${c.name}(${c.args.join(', ')}) matches its SQL signature`, () => {
      const params = fns.get(c.name);
      expect(params, `function public.${c.name} not found in migrations`).toBeDefined();
      const known = params!.map((p) => p.name);
      for (const a of c.args) expect(known, `adapter sends unknown parameter ${a}`).toContain(a);
      for (const p of params!.filter((x) => x.required)) expect(c.args, `adapter omits required ${p.name}`).toContain(p.name);
    });
  }

  it('no RPC the adapter uses is granted to anon (every API function is authenticated-only)', () => {
    const sql = readdirSync(migrationsDir).sort().map((f) => readFileSync(join(migrationsDir, f), 'utf8')).join('\n');
    expect(sql).not.toMatch(/grant\s+execute\s+on\s+function[^;]*\bto\s+[^;]*\banon\b/i);
  });
});

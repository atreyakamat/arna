#!/usr/bin/env node
// Contract check: every table, column and RPC argument the Supabase adapter uses must exist in the schema the
// migrations build. Catches "the app asks for something the database does not have" before anyone opens a phone.
// Usage: scripts/db.sh reset && node scripts/contract-check.mjs   (uses scripts/db.sh psql)
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const src = readFileSync(new URL('../packages/services/src/supabase.ts', import.meta.url), 'utf8')
const psql = (sql) => execFileSync('scripts/db.sh', ['psql', '-At', '-F', '|', '-c', sql], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)

const cols = new Map() // table -> Set(columns)
for (const r of psql("select table_name, column_name from information_schema.columns where table_schema = 'public'")) {
  const [t, c] = r.split('|'); if (!cols.has(t)) cols.set(t, new Set()); cols.get(t).add(c)
}
const fns = new Map() // name -> Set(arg names)
for (const r of psql("select p.proname, coalesce(array_to_string(p.proargnames, ','), '') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'")) {
  const [n, a] = r.split('|'); if (!fns.has(n)) fns.set(n, new Set()); a.split(',').filter(Boolean).forEach((x) => fns.get(n).add(x))
}

const consts = Object.fromEntries([...src.matchAll(/const (\w+_COLS) = '([^']+)'/g)].map((m) => [m[1], m[2]]))
const problems = []
// every constraint named in the user-facing message table must exist (a rename would silently bring raw text back)
const allConstraints = new Set([...psql("select conname from pg_constraint where connamespace = 'public'::regnamespace"), ...psql("select indexname from pg_indexes where schemaname = 'public'")])
for (const m of (src.match(/CONSTRAINT_TEXT[^{]*\{([\s\S]*?)\n\};/) ?? [, ''])[1].matchAll(/^\s*(\w+):/gm)) {
  if (!allConstraints.has(m[1])) problems.push(`CONSTRAINT_TEXT names "${m[1]}" which does not exist in the schema`)
}
const fks = new Set(psql("select conname from pg_constraint where contype = 'f'"))
const embeds = (s) => [...s.matchAll(/(?:\w+:)?(\w+)(?:!(\w+))?\(([^)]*)\)/g)]
const splitCols = (s) => s.replace(/(?:\w+:)?\w+(?:!\w+)?\([^)]*\)/g, '').split(',').map((x) => x.trim().split(':').pop().split('!')[0].trim()).filter((x) => x && x !== '*')

let checked = 0
for (const m of src.matchAll(/\.from\('(\w+)'\)/g)) {
  const table = m[1]
  if (!cols.has(table)) { problems.push(`table "${table}" does not exist`); continue }
  const rest = src.slice(m.index, m.index + 700)
  const stop = rest.indexOf('.from(', 10) // stay inside this statement chain
  const chain = stop > 0 ? rest.slice(0, stop) : rest
  const sel = chain.match(/\.select\((?:'([^']*)'|(\w+_COLS))/)
  if (sel) {
    const list = sel[1] ?? consts[sel[2]]
    if (!list) problems.push(`${table}: unknown column constant ${sel[2]}`)
    else for (const e of embeds(list)) {
      checked++
      if (!cols.has(e[1])) problems.push(`${table}: embedded table "${e[1]}" does not exist`)
      else if (e[2] && !fks.has(e[2])) problems.push(`${table}: foreign key "${e[2]}" does not exist`)
      else for (const c of splitCols(e[3])) { checked++; if (!cols.get(e[1]).has(c)) problems.push(`${e[1]}.${c} (embedded select) does not exist`) }
    }
    if (list) for (const c of splitCols(list)) { checked++; if (!cols.get(table).has(c)) problems.push(`${table}.${c} (select) does not exist`) }
  }
  const w = chain.match(/\.(?:insert|upsert|update)\(\s*\{([^}]*)\}/s)
  if (w) for (const k of w[1].matchAll(/(?:^|[,\s])(\w+)\s*:/g)) { checked++; if (!cols.get(table).has(k[1])) problems.push(`${table}.${k[1]} (write) does not exist`) }
  for (const f of chain.matchAll(/\.(?:eq|in|order|ilike)\('(\w+)'/g)) { checked++; if (!cols.get(table).has(f[1])) problems.push(`${table}.${f[1]} (filter/order) does not exist`) }
}
for (const m of src.matchAll(/\.rpc\('(\w+)'(?:,\s*\{([^}]*)\})?/gs)) {
  checked++
  if (!fns.has(m[1])) { problems.push(`rpc ${m[1]} does not exist`); continue }
  for (const k of (m[2] ?? '').matchAll(/(?:^|[,\s])(p_\w+)\s*:/g)) { checked++; if (!fns.get(m[1]).has(k[1])) problems.push(`rpc ${m[1]} has no argument ${k[1]}`) }
}
if (problems.length) { console.error('CONTRACT PROBLEMS:\n- ' + [...new Set(problems)].join('\n- ')); process.exit(1) }
console.log(`ok - ${checked} table/column/rpc references match the schema`)

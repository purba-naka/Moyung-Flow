import { chromium } from '@playwright/test'
const API = 'http://127.0.0.1:8791/api'
const CSV = 'Item,Qty\n' + Array.from({ length: 200 }, (_, i) => `item${i % 9},${i % 7}`).join('\n') + '\n'
async function j(r) { if (!r.ok) throw new Error(r.status + ' ' + await r.text()); const t = await r.text(); return t ? JSON.parse(t) : null }
async function mk(id, spec) {
  await j(await fetch(`${API}/jobs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, title: id }) }))
  const fd = new FormData(); fd.append('file', new Blob([CSV], { type: 'text/csv' }), 'sales.csv')
  await j(await fetch(`${API}/jobs/${id}/files?role=sales`, { method: 'POST', body: fd }))
  await j(await fetch(`${API}/jobs/${id}/spec`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec_json: JSON.stringify(spec), note: 'perf' }) }))
}
const small = { sources: { sales: { kind: 'csv', file_role: 'sales' } }, steps: [{ id: 'big', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 1' } }, { id: 'all', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 0' } }],
  checks: { qty_ok: { kind: 'not_null', table: 'big', columns: ['Qty'] } }, outputs: { big_out: { input: 'big' }, all_out: { input: 'all' } } }
const steps = [], outputs = {}
for (let i = 0; i < 40; i++) steps.push({ id: `s${i}`, node: 'filter', inputs: [i < 10 ? 'sales' : `s${i - 10}`], config: { where: `"Qty" > ${i % 5}` } })
for (let i = 0; i < 39; i++) outputs[`o${i}`] = { input: `s${i}` }
const big = { sources: { sales: { kind: 'csv', file_role: 'sales' } }, steps, checks: { qc: { kind: 'not_null', table: 's0', columns: ['Qty'] } }, outputs }
const ids = { small: 'pf-small', big: 'pf-big' }
if (process.argv[2] === 'seed') { await mk(ids.small, small); await mk(ids.big, big); for (let i = 0; i < 28; i++) await mk('pf-p' + String(i).padStart(2, '0'), small); const all = [ids.small, ids.big, ...Array.from({ length: 28 }, (_, i) => 'pf-p' + String(i).padStart(2, '0'))]; for (const id of all) { const r = await fetch(API + '/jobs/' + id + '/runs', { method: 'POST' }); if (!r.ok) console.log('run', id, r.status, (await r.text()).slice(0, 200)); for (let k = 0; k < 100; k++) { const jb = await (await fetch(API + '/jobs/' + id)).json(); if (!jb.running) break; await new Promise((z) => setTimeout(z, 200)) } } console.log('seeded', all.length); process.exit(0) }


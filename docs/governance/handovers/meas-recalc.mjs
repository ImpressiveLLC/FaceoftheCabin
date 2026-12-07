#!/usr/bin/env node
// Recalculate review-cycle intervals from MEAS-2026-12-06-five-pr-events.csv.
// Standard library only, read-only. Usage: node meas-recalc.mjs [file.csv]
// Intervals use the API createdAt columns (UTC). Header columns are the time each author wrote
// in the comment text (CST) and are reported only to show how far they differ from the API.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const file = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), 'MEAS-2026-12-06-five-pr-events.csv');

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const t = (s) => (s ? Date.parse(s) : NaN);
const mins = (a, b) => (Number.isNaN(a) || Number.isNaN(b) ? null : (b - a) / 60000);
const fmt = (m) => (m === null ? 'NOT_MEASURED' : `${Math.floor(m)}m${String(Math.round((m % 1) * 60)).padStart(2, '0')}s`);
const median = (xs) => { const v = xs.filter((x) => x !== null).sort((a, b) => a - b); if (!v.length) return null; const k = v.length >> 1; return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; };

const rows = parseCsv(readFileSync(file, 'utf8'));
for (const r of rows) {
  r.toAck = mins(t(r.ready_utc), t(r.ack_utc));
  r.toVerdict = mins(t(r.ready_utc), t(r.verdict_utc));
  r.cleanToMerge = r.verdict_kind === 'CLEAN' ? mins(t(r.verdict_utc), t(r.merged_at_utc)) : null;
  // header minus API, in minutes: header HH:MM (CST, UTC-6) against the API time converted to CST
  const hdr = (h, u) => { const m = /(\d\d):(\d\d)$/.exec(h || ''); if (!m || !u) return null; const d = new Date(Date.parse(u) - 6 * 3600e3); return (+m[1] * 60 + +m[2]) - (d.getUTCHours() * 60 + d.getUTCMinutes()); };
  r.readyHdr = hdr(r.ready_header, r.ready_utc);
}

console.log('Per episode (API times):');
for (const r of rows) console.log(`#${r.pr} ep${r.episode} ${r.full_sha.slice(0, 8)} ${r.work_type.split(' (')[0]} ${r.window.split(' ')[0]}: ACK ${fmt(r.toAck)}, ${r.verdict_kind} ${fmt(r.toVerdict)}, CLEAN to merge ${fmt(r.cleanToMerge)}, header-minus-API on READY ${r.readyHdr === null ? 'n/a' : r.readyHdr + ' min'}`);

function agg(label, set) {
  console.log(`${label} (n=${set.length}): median ACK ${fmt(median(set.map((r) => r.toAck)))}; median READY to verdict ${fmt(median(set.map((r) => r.toVerdict)))}; median CLEAN to merge ${fmt(median(set.map((r) => r.cleanToMerge)))} (n=${set.filter((r) => r.cleanToMerge !== null).length})`);
}
console.log('\nAggregates, kept separate. All Cowork-reported unless Codex has reproduced them.');
agg('All episodes', rows);
for (const w of [...new Set(rows.map((r) => r.window))]) agg(`Window ${w}`, rows.filter((r) => r.window === w));
for (const k of [...new Set(rows.map((r) => r.work_type))]) agg(`Work type ${k.split(' (')[0]}`, rows.filter((r) => r.work_type === k));
for (const a of [...new Set(rows.map((r) => r.author))]) agg(`Author ${a}`, rows.filter((r) => r.author === a));
const hp = new Map(); for (const r of rows) hp.set(r.pr, (hp.get(r.pr) || 0) + (r.verdict_kind === 'HOLD' ? 1 : 0));
console.log(`\nHOLD rounds per PR: ${[...hp].map(([k, v]) => `#${k}=${v}`).join(', ')}`);
const last = new Map(); for (const r of rows) last.set(r.pr, r);
const firstReady = new Map(); for (const r of rows) if (!firstReady.has(r.pr)) firstReady.set(r.pr, r);
console.log('First READY to merge: ' + [...last].map(([pr, r]) => `#${pr} ${fmt(mins(t(firstReady.get(pr).ready_utc), t(r.merged_at_utc)))}`).join(', '));
console.log('Scheduler delay recorded: ' + rows.filter((r) => r.scheduler_delay_recorded !== 'NOT_MEASURED').map((r) => `#${r.pr} ep${r.episode}`).join(', ') + '; all other episodes NOT_MEASURED');

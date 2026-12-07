#!/usr/bin/env node
// Baseline census and SHA-keyed event extractor. Node standard library only; fetches with `gh api` (REST).
// Usage: node base-extract.mjs --start 2026-12-05T19:50:00Z --end 2026-12-06T19:50:00Z --out <prefix> [--hub 656]
// Writes <prefix>-census.csv and <prefix>-episodes.csv. Nothing is estimated: an event not found is MISSING.
// Keyed by the full SHA of each commit in each PR. Only comments created at or before the PR's merged_at count.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const REPO = 'ImpressiveLLC/FaceoftheCabin';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const START = arg('start'), END = arg('end'), OUT = arg('out'), HUB = arg('hub', '656');
if (!START || !END || !OUT) { console.error('need --start --end --out'); process.exit(2); }
const gh = (path, jq) => execFileSync('gh', ['api', path, '--paginate', '--jq', jq], { encoding: 'utf8', maxBuffer: 1 << 28 })
  .split('\n').filter(Boolean).map(l => JSON.parse(l));
const q = s => { s = String(s ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const comments = p => gh(p, '.[] | {id, created_at, body} | tojson');

const prs = gh(`repos/${REPO}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`,
  '.[] | select(.merged_at != null) | {number, merged_at, head: .head.sha, merge_sha: .merge_commit_sha, title} | tojson')
  .filter(p => p.merged_at >= START && p.merged_at < END).sort((a, b) => a.merged_at < b.merged_at ? -1 : 1);
const hub = comments(`repos/${REPO}/issues/${HUB}/comments`).map(x => ({ ...x, where: HUB }));

const docsOnly = f => /^docs\//.test(f) || /\.md$/.test(f) || /^\.(claude|agents)\/skills\//.test(f);
const census = [['pr', 'merged_at_utc', 'head_sha', 'merge_sha', 'file_count', 'work_type_rule', 'title']];
const eps = [['pr', 'full_sha', 'ready_id', 'ready_where', 'ready_utc', 'ready_header', 'ack_id', 'ack_where', 'ack_utc', 'ack_same_comment_as_verdict',
  'verdict_kind', 'verdict_id', 'verdict_where', 'verdict_utc', 'verdict_kinds_seen', 'merged_at_utc', 'flags']];
const first2 = b => b.split('\n').slice(0, 2).join(' ');
for (const p of prs) {
  const files = gh(`repos/${REPO}/pulls/${p.number}/files`, '.[].filename | tojson');
  census.push([p.number, p.merged_at, p.head, p.merge_sha, files.length, files.every(docsOnly) ? 'docs_only' : 'docs_plus_other', p.title]);
  const shas = gh(`repos/${REPO}/pulls/${p.number}/commits`, '.[].sha | tojson');
  const pool = hub.concat(comments(`repos/${REPO}/issues/${p.number}/comments`).map(x => ({ ...x, where: 'PR' })))
    .filter(x => x.created_at <= p.merged_at).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
  const found = new Map();
  for (const x of pool) {
    const f2 = first2(x.body), l1 = x.body.split('\n')[0];
    for (const s of shas) {
      const full = x.body.includes(s), short = x.body.includes(s.slice(0, 8));
      if (!full && !short) continue;
      let e = found.get(s);
      const get = () => e || (e = { sha: s, kinds: [] }, found.set(s, e), e);
      const verdict = f2.match(/\b(CLEAN|HOLD)\b/);
      const ackFirst = /\bACK\b/.test(f2);
      if (/\bREADY\b/.test(f2) && full) { get(); if (!e.ready) e.ready = { id: x.id, where: x.where, t: x.created_at, h: (x.body.match(/^(COWORK|CODEX|CODE)\b/) || [, 'UNKNOWN'])[1] }; continue; }
      if (verdict) {
        get(); e.kinds.push(verdict[1]);
        if (!e.verdict) e.verdict = { kind: verdict[1], id: x.id, where: x.where, t: x.created_at };
        // combined "ACK ... CLEAN|HOLD": also the ACK, independent of whether a verdict was seen before
        if (ackFirst && f2.search(/\bACK\b/) < f2.search(/\b(CLEAN|HOLD)\b/) && !e.ack) { e.ack = { id: x.id, where: x.where, t: x.created_at }; e.same = 'yes'; }
        continue;
      }
      if (ackFirst && (l1.includes(s.slice(0, 8)) || l1.includes('#' + p.number + ' '))) { get(); if (!e.ack) e.ack = { id: x.id, where: x.where, t: x.created_at }; }
    }
  }
  if (!found.size) eps.push([p.number, 'NO_EPISODE', ...Array(14).fill('MISSING'), p.merged_at, 'no READY, ACK or verdict names any commit of this PR']);
  for (const e of found.values()) {
    const flags = [];
    if (!e.ready) flags.push('READY MISSING');
    if (!e.ack) flags.push('ACK MISSING');
    if (!e.verdict) flags.push('VERDICT MISSING');
    if (new Set(e.kinds).size > 1) flags.push('AMBIGUOUS: both HOLD and CLEAN name this SHA');
    const M = 'MISSING', r = e.ready, a = e.ack, v = e.verdict;
    eps.push([p.number, e.sha, r?.id ?? M, r?.where ?? M, r?.t ?? M, r?.h ?? M, a?.id ?? M, a?.where ?? M, a?.t ?? M, e.same ?? 'no',
      v?.kind ?? M, v?.id ?? M, v?.where ?? M, v?.t ?? M, [...new Set(e.kinds)].join('+') || M, p.merged_at, flags.join('; ')]);
  }
}
fs.writeFileSync(OUT + '-census.csv', census.map(r => r.map(q).join(',')).join('\n') + '\n');
fs.writeFileSync(OUT + '-episodes.csv', eps.map(r => r.map(q).join(',')).join('\n') + '\n');
console.log(`census ${census.length - 1} PRs, ${eps.length - 1} episode rows`);

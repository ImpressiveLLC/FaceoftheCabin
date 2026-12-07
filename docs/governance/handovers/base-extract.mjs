#!/usr/bin/env node
// Baseline census and SHA-keyed event extractor. Node standard library only; fetches with `gh api` (REST).
// Usage: node base-extract.mjs --start 2026-12-05T19:50:00Z --end 2026-12-06T19:50:00Z --out <prefix> [--hub 656]
// Writes <prefix>-census.csv and <prefix>-episodes.csv. Nothing is estimated: an event not declared is MISSING.
// An event exists only where a comment DECLARES it (see parseDeclaration). A SHA that is merely mentioned in a body never
// creates an episode or an event. Only comments created at or before the PR's merged_at count.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const HEADER = /^\**\s*(?:(CODEX-PROXY|CODEX PMO|CODEX|COWORK|CODE)\b(?:[^\n]{0,60}?:(?=[\s*]|$)\**\s*|\s+(?=ACK\b|CLEAN\b|HOLD\b|READY\b)))/;
const ACK_PART = String.raw`(?:ACK(?:\s+#\d+)?(?:\s+and\s+(?:delta\s+)?)?\s*)?`;
const VERDICT = new RegExp(String.raw`^${ACK_PART}(CLEAN|HOLD)\b[:\s]*(?:(?:on|of|for)\s+)?(?:#\d+\s+)?([0-9a-f]{7,40})\b`);
const ACK_ONLY = /^ACK\b(?:\s+#\d+)?\s+([0-9a-f]{7,40})\b/;
const READY_LINE = /^\W*READY\b/;

// Returns {speaker, kind, ack, sha}|null for one comment body. Only the declaration itself, never a mention elsewhere.
//   kind READY: the line starts with READY and the first 40-hex SHA in the first six lines is the target.
//   kind CLEAN/HOLD: the first line, after an optional speaker header, is [ACK [and [delta]]] CLEAN|HOLD <sha>; ack=true when ACK is declared.
//   kind ACK: the first line, after the header, is ACK [#pr] <sha>.
export function parseDeclaration(body) {
  const lines = body.split('\n');
  let first = lines[0].trim();
  const h = first.match(HEADER);
  const speaker = h ? h[1] : 'UNKNOWN';
  const rest = (h ? first.slice(h[0].length) : first).replace(/^\**\s*/, '').trim();
  let m = rest.match(VERDICT);
  if (m) return { speaker, kind: m[1], ack: /^ACK\b/.test(rest), sha: m[2] };
  m = rest.match(ACK_ONLY);
  if (m) return { speaker, kind: 'ACK', ack: true, sha: m[1] };
  // READY: a line that STARTS with READY (line one after the header, or any of the first 12 lines); the target is the first full SHA
  // in that line or the two lines after it. Other SHAs elsewhere in the body are ignored.
  // Also a READY directly adjacent to its SHA anywhere in the first 12 lines ("... READY <sha>, PR 711"), since an ACK-and-READY
  // comment can carry the declaration after a long first sentence. "READY" with no SHA next to it declares nothing.
  const text12 = lines.slice(0, 12).join('\n');
  const adj = text12.match(/\bREADY\s+(?:#\d+\s+)?(?:head\s+)?([0-9a-f]{40})\b/);
  if (adj) {
    const near = [...new Set(text12.slice(adj.index, adj.index + 200).match(/\b[0-9a-f]{40}\b/g) || [])];
    return { speaker, kind: 'READY', ack: false, sha: adj[1], readyShas: near };
  }
  const cand = [rest, ...lines.slice(1, 12).map(l => l.replace(/^[\s*>-]+/, '').trim())];
  for (let i = 0; i < cand.length; i++) {
    if (!READY_LINE.test(cand[i])) continue;
    const win = [cand[i], ...cand.slice(i + 1, i + 3)].join('\n');
    const shas = [...new Set(win.match(/\b[0-9a-f]{40}\b/g) || [])];
    return { speaker, kind: 'READY', ack: false, sha: shas[0] ?? null, readyShas: shas };
  }
  return null;
}

// Map a declared sha (7..40 hex) to the PR commit it names, or null.
export function bindToCommit(sha, commits) {
  if (!sha) return null;
  const hit = commits.filter(c => c.startsWith(sha));
  return hit.length === 1 ? hit[0] : null;
}

export const EPISODE_HEADER = ['pr', 'full_sha', 'ready_id', 'ready_where', 'ready_utc', 'ready_speaker', 'ack_id', 'ack_where', 'ack_utc', 'ack_speaker',
  'ack_same_comment_as_verdict', 'verdict_kind', 'verdict_id', 'verdict_where', 'verdict_utc', 'verdict_speaker', 'verdict_kinds_seen', 'merged_at_utc', 'flags'];

export function episodesForPr(pr, mergedAt, commits, pool) {
  const found = new Map();
  const ep = s => found.get(s) || (found.set(s, { sha: s, kinds: [], readyShas: 0 }), found.get(s));
  for (const x of pool.filter(x => x.created_at <= mergedAt).sort((a, b) => a.created_at < b.created_at ? -1 : 1)) {
    const d = parseDeclaration(x.body);
    if (!d) continue;
    const s = bindToCommit(d.sha, commits);
    if (!s) continue;
    const e = ep(s);
    const at = { id: x.id, where: x.where, t: x.created_at, who: d.speaker };
    if (d.kind === 'READY') { if (!e.ready) { e.ready = at; e.readyAmbiguous = d.readyShas.length > 1; } }
    else if (d.kind === 'ACK') { if (!e.ack) e.ack = at; }
    else { e.kinds.push(d.kind); if (!e.verdict) e.verdict = { ...at, kind: d.kind };
      if (d.ack && !e.ack) { e.ack = at; e.same = 'yes'; } }
  }
  const rows = [];
  const M = 'MISSING';
  if (!found.size) {
    const r = Array(EPISODE_HEADER.length).fill(M);
    r[0] = pr; r[1] = 'NO_EPISODE'; r[EPISODE_HEADER.length - 2] = mergedAt; r[EPISODE_HEADER.length - 1] = 'no comment declares READY, ACK, CLEAN or HOLD for any commit of this PR';
    rows.push(r);
  }
  for (const e of found.values()) {
    const flags = [];
    if (!e.ready) flags.push('READY MISSING');
    if (!e.ack) flags.push('ACK MISSING');
    if (!e.verdict) flags.push('VERDICT MISSING');
    if (e.readyAmbiguous) flags.push('AMBIGUOUS: READY lines name more than one full SHA, first used');
    if (new Set(e.kinds).size > 1) flags.push('AMBIGUOUS: both HOLD and CLEAN declared for this SHA');
    const r = e.ready, a = e.ack, v = e.verdict;
    rows.push([pr, e.sha, r?.id ?? M, r?.where ?? M, r?.t ?? M, r?.who ?? M, a?.id ?? M, a?.where ?? M, a?.t ?? M, a?.who ?? M, e.same ?? 'no',
      v?.kind ?? M, v?.id ?? M, v?.where ?? M, v?.t ?? M, v?.who ?? M, [...new Set(e.kinds)].join('+') || M, mergedAt, flags.join('; ')]);
  }
  for (const r of rows) if (r.length !== EPISODE_HEADER.length) throw new Error(`row width ${r.length} != ${EPISODE_HEADER.length} for PR ${pr}`);
  return rows;
}

const q = s => { s = String(s ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function main() {
  const REPO = 'ImpressiveLLC/FaceoftheCabin';
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
  const START = arg('start'), END = arg('end'), OUT = arg('out'), HUB = arg('hub', '656');
  if (!START || !END || !OUT) { console.error('need --start --end --out'); process.exit(2); }
  const gh = (path, jq) => execFileSync('gh', ['api', path, '--paginate', '--jq', jq], { encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\n').filter(Boolean).map(l => JSON.parse(l));
  const comments = p => gh(p, '.[] | {id, created_at, body} | tojson');
  const prs = gh(`repos/${REPO}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`,
    '.[] | select(.merged_at != null) | {number, merged_at, head: .head.sha, merge_sha: .merge_commit_sha, title} | tojson')
    .filter(p => p.merged_at >= START && p.merged_at < END).sort((a, b) => a.merged_at < b.merged_at ? -1 : 1);
  const hub = comments(`repos/${REPO}/issues/${HUB}/comments`).map(x => ({ ...x, where: HUB }));
  const docsOnly = f => /^docs\//.test(f) || /\.md$/.test(f) || /^\.(claude|agents)\/skills\//.test(f);
  const census = [['pr', 'merged_at_utc', 'head_sha', 'merge_sha', 'file_count', 'work_type_rule', 'title']];
  const eps = [EPISODE_HEADER];
  for (const p of prs) {
    const files = gh(`repos/${REPO}/pulls/${p.number}/files`, '.[].filename | tojson');
    census.push([p.number, p.merged_at, p.head, p.merge_sha, files.length, files.every(docsOnly) ? 'docs_only' : 'docs_plus_other', p.title]);
    const commits = gh(`repos/${REPO}/pulls/${p.number}/commits`, '.[].sha | tojson');
    const pool = hub.concat(comments(`repos/${REPO}/issues/${p.number}/comments`).map(x => ({ ...x, where: 'PR' })));
    eps.push(...episodesForPr(p.number, p.merged_at, commits, pool));
  }
  fs.writeFileSync(OUT + '-census.csv', census.map(r => r.map(q).join(',')).join('\n') + '\n');
  fs.writeFileSync(OUT + '-episodes.csv', eps.map(r => r.map(q).join(',')).join('\n') + '\n');
  console.log(`census ${census.length - 1} PRs, ${eps.length - 1} episode rows`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

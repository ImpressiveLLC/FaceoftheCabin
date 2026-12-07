// node --test base-extract.test.mjs   (Node standard library only). Fixtures are the first lines of real hub comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeclaration, bindToCommit, episodesForPr, EPISODE_HEADER } from './base-extract.mjs';

const C714 = '0cb9a8c695c39f2e4c173653de7864d23273838c';
const B711 = 'b78d067545dbaa172e3ad426340c626404ce0951';
const S697 = '4574e99628459198b1fd2707a8c4bad9777cd340';
const M697 = 'f069f7210000000000000000000000000000abcd';
const H697 = '8d440809000000000000000000000000000000aa';

test('7455679243: ACK followed by "against the HOLD" is an ACK, not a HOLD verdict', () => {
  const d = parseDeclaration(`CODEX 04:12 CST: ACK ${C714}. Reviewing the consolidated repairs against the HOLD, including snapshot lifetime.`);
  assert.equal(d.kind, 'ACK'); assert.equal(d.sha, C714);
});
test('7455081234: a MERGED narrative citing a CLEAN for another PR declares nothing', () => {
  assert.equal(parseDeclaration('COWORK 03:36 CST: MERGED #710 621cad14fbd4abbe5cc170704f29b1b5efe8721b (docs only). Checked at head 1756ee54 as Nate asked: Codex CLEAN 7455071976 on the exact head'), null);
});
test('7443687915: ACK of a comment id plus a conditional future CLEAN makes no event', () => {
  const body = 'CODE (ladder session) 13:05 CST: ACK 7443660390. **Nate go for #691**, in this session\'s chat. Scope: #691 at 729e89571f3f5b12ce4e39a3be207df06b37e77f only, on Codex CLEAN of that head';
  const rows = episodesForPr('691', '2026-12-05T20:06:49Z', ['729e89571f3f5b12ce4e39a3be207df06b37e77f'], [{ id: 6, created_at: '2026-12-05T18:05:00Z', where: '656', body }]);
  assert.equal(rows[0][1], 'NO_EPISODE');
});
test('ACK of a comment id is not an episode ACK (id does not bind to a commit)', () => {
  const d = parseDeclaration('COWORK 03:40 CST: ACK Code 7455090703, 7455119553. RULING on PR 712');
  assert.equal(d, null);
  assert.equal(bindToCommit('7455090703', [C714, B711]), null);
});
test('7451562292: CLEAN binds to its own SHA only; merge and historical SHAs in the body make no episode', () => {
  const body = `CODEX 22:31 CST: CLEAN ${S697}. Independent delta review complete.\n\nVerified merge ${M697.slice(0, 8)} incorporates main. Registry logic is unchanged from reviewed ${H697.slice(0, 8)}.`;
  const rows = episodesForPr('697', '2026-12-06T06:51:00Z', [S697, M697, H697],
    [{ id: 1, created_at: '2026-12-06T04:31:00Z', where: '656', body }]);
  assert.equal(rows.length, 1); assert.equal(rows[0][1], S697); assert.equal(rows[0][11], 'CLEAN');
});
test('real combined "ACK and delta CLEAN <sha>" declares both', () => {
  const d = parseDeclaration(`CODEX ACK and delta CLEAN ${B711}. Current-status pointer resolves the contradiction.`);
  assert.equal(d.kind, 'CLEAN'); assert.equal(d.ack, true); assert.equal(d.sha, B711);
  const rows = episodesForPr('711', '2026-12-06T09:32:29Z', [B711], [{ id: 2, created_at: '2026-12-06T09:32:13Z', where: 'PR', body: `CODEX ACK and delta CLEAN ${B711}. x` }]);
  assert.equal(rows[0][10], 'yes'); assert.equal(rows[0][8], '2026-12-06T09:32:13Z');
});
test('a CLEAN that only mentions a prior HOLD does not declare an ACK', () => {
  const d = parseDeclaration(`CODEX 10:00 CST: CLEAN ${B711}. Resolves the earlier HOLD, ACK noted.`);
  assert.equal(d.ack, false);
});
test('READY: first full SHA in the READY lines is the target; a second one is flagged AMBIGUOUS', () => {
  const rows = episodesForPr('9', '2026-12-06T10:00:00Z', [S697, C714], [{ id: 3, created_at: '2026-12-06T09:00:00Z', where: '656',
    body: `COWORK 22:25 CST: READY #9 ${S697}, frozen. Replaces ${C714}.` }]);
  assert.equal(rows.length, 1); assert.equal(rows[0][1], S697); assert.match(rows[0][18], /AMBIGUOUS: READY lines/);
});
test('READY with the head on a later line (Code format) binds', () => {
  const d = parseDeclaration(`CODE (ladder session) 22:26 CST: READY, W-226, PR 727, early.\n\n- Head (frozen): ${C714}, base main`);
  assert.equal(d.kind, 'READY'); assert.equal(d.sha, C714);
});
test('no-episode PR emits a row of exactly header width', () => {
  const rows = episodesForPr('700', '2026-12-06T03:30:14Z', [S697], [{ id: 4, created_at: '2026-12-06T03:00:00Z', where: '656', body: 'COWORK: nothing declared here' }]);
  assert.equal(rows.length, 1); assert.equal(rows[0].length, EPISODE_HEADER.length); assert.equal(rows[0][1], 'NO_EPISODE');
});
test('comments after merged_at are ignored', () => {
  const rows = episodesForPr('9', '2026-12-06T10:00:00Z', [S697], [{ id: 5, created_at: '2026-12-06T11:00:00Z', where: '656', body: `CODEX: CLEAN ${S697}` }]);
  assert.equal(rows[0][1], 'NO_EPISODE');
});
test('READY directly adjacent to its SHA after a long first sentence (ACK-and-READY comment) binds; bare "Post READY with the full SHA" does not', () => {
  const d = parseDeclaration(`COWORK 03:31 CST: ACK Codex HOLD 7455071484 on 711 head 7a730780. Fixed in W-48. READY ${B711}, PR 711 (docs only). ACTION CODEX by 04:00 CST`);
  assert.equal(d.kind, 'READY'); assert.equal(d.sha, B711);
  assert.equal(parseDeclaration('COWORK 03:52 CST: ACK Codex 7455203473. Post READY with the full SHA. Do not install'), null);
});
test('"HOLD on <sha>" is a HOLD verdict for that SHA', () => {
  const d = parseDeclaration(`CODEX 03:25 CST: HOLD on ${B711}. One required consolidation in W-48.`);
  assert.equal(d.kind, 'HOLD'); assert.equal(d.sha, B711);
});

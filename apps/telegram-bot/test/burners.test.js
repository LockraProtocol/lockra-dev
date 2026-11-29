import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseItems, rank, weekStart, isPostTime, createBurners, runWeekly, DEAD } from '../src/burners.js';

const TOKEN = '0x2fc6de9c65a620f918ca7d1191d3afa495ca2898';
const ARENA = '0xdeb2de828bd776d5ac575c153886a8c0d02f9dbc';
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40);
const E18 = 10n ** 18n;
const item = (from, amount, ts, to = DEAD) => ({ from: { hash: from }, to: { hash: to }, total: { value: String(BigInt(amount) * E18) }, timestamp: ts, token: { address_hash: TOKEN } });

test('parseItems keeps only burns of the token', () => {
  const b = parseItems([item(A, 5, '2026-11-20T10:00:00Z'), item(B, 3, '2026-11-20T10:00:00Z', A), { ...item(B, 1, '2026-11-20T10:00:00Z'), token: { address_hash: A } }], TOKEN);
  assert.equal(b.length, 1);
  assert.equal(b[0].from, A);
  assert.equal(b[0].amount, 5n * E18);
});

test('rank sums per wallet, sorts, and keeps contract fees apart', () => {
  const burns = parseItems([item(A, 5, '2026-11-20T10:00:00Z'), item(B, 8, '2026-11-21T10:00:00Z'), item(A, 4, '2026-11-22T10:00:00Z'), item(ARENA, 500, '2026-11-26T13:00:00Z')], TOKEN);
  const r = rank(burns, { contracts: [ARENA] });
  assert.deepEqual(r.rows.map((x) => [x.address, x.amount / E18, x.count]), [[A, 9n, 2], [B, 8n, 1]]);
  assert.equal(r.total, 517n * E18);
  assert.equal(r.fees, 500n * E18);
  assert.equal(rank(burns, { contracts: [ARENA], sinceMs: Date.parse('2026-11-21T00:00:00Z') }).rows[0].address, B);
});

test('weekStart is Monday 00:00 CET and isPostTime is Sunday evening CET', () => {
  // Sunday 29 Nov 2026 19:30 UTC = 20:30 CET
  const sun = Date.parse('2026-11-29T19:30:00Z');
  assert.equal(new Date(weekStart(sun)).toISOString(), '2026-11-22T23:00:00.000Z');
  assert.equal(isPostTime(sun, 20), true);
  assert.equal(isPostTime(Date.parse('2026-11-29T18:30:00Z'), 20), false);
  assert.equal(isPostTime(Date.parse('2026-11-28T20:30:00Z'), 20), false);
});

function fakeFetch(pages) {
  const calls = [];
  const f = async (url) => { calls.push(url); const i = calls.length - 1; return { ok: true, json: async () => pages[i] }; };
  f.calls = calls; return f;
}

test('board pages through the explorer and caches', async () => {
  const f = fakeFetch([{ items: [item(A, 5, '2026-11-28T10:00:00Z')], next_page_params: { block_number: 9, index: 2 } }, { items: [item(B, 2, '2026-11-01T10:00:00Z'), item(ARENA, 500, '2026-11-28T10:00:00Z')], next_page_params: null }]);
  const br = createBurners({ explorer: 'https://x', token: TOKEN, contracts: [ARENA], fetch: f, now: () => Date.parse('2026-11-29T12:00:00Z') });
  const html = await br.board();
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[1], /block_number=9&index=2/);
  assert.match(html, /Total burned: <b>507 \$LOCKRA<\/b> by 2 wallets/);
  assert.match(html, /Arena fees: 500/);
  assert.match(html, /This week<\/b>\n🥇 .*aaaa/);
  await br.board();
  assert.equal(f.calls.length, 2, 'cached');
});

test('runWeekly posts once per week', async () => {
  const sent = []; let saved = {};
  const ctrl = new AbortController();
  const burners = { weekly: async () => 'TOP' };
  const file = { load: async () => saved, save: async (d) => { saved = d; } };
  let ticks = 0;
  const p = runWeekly({ burners, file, chats: ['1', '2'], send: async (c, h) => sent.push([c, h]), now: () => Date.parse('2026-11-29T19:30:00Z'), signal: ctrl.signal, intervalMs: 1, log: () => {} });
  await new Promise((r) => setTimeout(r, 30)); ctrl.abort(); await p; ticks;
  assert.deepEqual(sent, [['1', 'TOP'], ['2', 'TOP']]);
  assert.equal(saved.posted, '2026-11-22');
});

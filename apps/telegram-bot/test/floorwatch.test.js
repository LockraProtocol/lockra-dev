import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFloor, alertText } from '../src/floorwatch.js';

const mem = () => { let d = {}; return { load: async () => d, save: async (x) => { d = x; }, get: () => d }; };
const fl = (q) => ({ load: async () => ({ quote: 'ETH', priceQuote: q, priceUsd: q * 3000, mcapUsd: q * 3000 * 1e9, backing: 5.26 }) });

test('first check only records the floor', async () => {
  const sent = []; const file = mem();
  assert.equal(await checkFloor({ floor: fl(1e-8), file, chats: ['g'], send: async (c, h) => sent.push(h) }), false);
  assert.equal(file.get().base, 1e-8);
  assert.equal(sent.length, 0);
});

test('posts once the floor is 5% higher, then waits for the next step', async () => {
  const sent = []; const file = mem(); let t = 10 * 3600_000;
  const o = { file, chats: ['g'], send: async (c, h) => sent.push(h), now: () => t };
  await checkFloor({ ...o, floor: fl(1e-8) });
  assert.equal(await checkFloor({ ...o, floor: fl(1.03e-8) }), false); // +3%
  assert.equal(await checkFloor({ ...o, floor: fl(1.06e-8) }), true); // +6%
  assert.match(sent[0], /floor just went up 6\.0%/);
  assert.match(sent[0], /Backing the floor: <b>5\.260 ETH<\/b>/);
  assert.equal(await checkFloor({ ...o, floor: fl(1.2e-8) }), false); // cooldown
  t += 31 * 60_000;
  assert.equal(await checkFloor({ ...o, floor: fl(1.2e-8) }), true);
  assert.equal(sent.length, 2);
});

test('alertText falls back to the ETH price without a USD price', () => {
  assert.match(alertText({ quote: 'ETH', priceQuote: 2e-8, priceUsd: null }, 1e-8), /up 100%/);
});

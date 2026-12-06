import { test } from 'node:test';
import assert from 'node:assert/strict';
import { floorCall, decodeFloor, floorPrice, usd, createFloor, FOBO_HOOK } from '../src/floor.js';

const TOKEN = '0x2fc6de9c65a620f918ca7d1191d3afa495ca2898';
const w = (v) => BigInt.asUintN(256, BigInt(v)).toString(16).padStart(64, '0');
const sqrtAt = (tick) => BigInt(Math.round(Math.sqrt(1.0001 ** tick) * 2 ** 96));

test('floorCall encodes floorOf(keyFor(quote, token))', () => {
  const d = floorCall(TOKEN, '0x0000000000000000000000000000000000000000');
  assert.equal(d.slice(0, 10), '0xfb16a3a9');
  assert.equal(d.length, 10 + 64 * 5);
  assert.ok(d.includes(TOKEN.slice(2)));
  assert.ok(d.endsWith(FOBO_HOOK.slice(2)));
  assert.equal(d.slice(10 + 64 * 3, 10 + 64 * 4), w(60));
});

test('decodeFloor reads a negative tick, the price and the supply', () => {
  const f = decodeFloor('0x' + w(-120) + w(123n) + w(10n ** 27n));
  assert.deepEqual(f, { tickF: -120, sqrtPriceX96: 123n, circulating: 10n ** 27n });
  assert.equal(decodeFloor('0x'), null);
});

test('floorPrice inverts token-per-quote into quote per token', () => {
  // tick 200000: 1.0001^200000 tokens per ETH → 1.0001^-200000 ETH per token
  const p = floorPrice(sqrtAt(200000));
  assert.ok(Math.abs(p / 1.0001 ** -200000 - 1) < 1e-9);
  // a 6-decimal quote: same raw ratio, 10^12 more quote units per token
  assert.ok(Math.abs(floorPrice(sqrtAt(200000), 18, 6) / (1.0001 ** -200000 * 1e12) - 1) < 1e-9);
});

test('usd formats tiny prices and market caps', () => {
  assert.equal(usd(0.0000123456), '$0.00001235');
  assert.equal(usd(40700), '$40.7K');
  assert.equal(usd(1_250_000), '$1.25M');
  assert.equal(usd(null), '–');
});

test('createFloor prices the ETH floor and compares it with the market', async () => {
  let calls = 0;
  const rpc = async (m, [call]) => { assert.equal(m, 'eth_call'); if (call.data === '0x18160ddd') return '0x' + w(10n ** 27n); calls++; assert.equal(call.to, FOBO_HOOK); return '0x' + w(200000) + w(sqrtAt(200000)) + w(900_000_000n * 10n ** 18n); };
  const floor = createFloor({ rpc, token: TOKEN, ethUsd: async () => 3000, price: async () => 3000 * 1.0001 ** -200000 * 1.5 });
  const f = await floor.load();
  assert.equal(f.quote, 'ETH');
  assert.ok(Math.abs(f.priceUsd / (3000 * 1.0001 ** -200000) - 1) < 1e-9);
  assert.ok(Math.abs(f.mcapUsd / (f.priceUsd * 1e9) - 1) < 1e-9); // total supply, not circulating
  const html = await floor.text();
  assert.match(html, /\$LOCKRA Floor/);
  assert.match(html, /Floor market cap: <b>\$/);
  assert.match(html, /\+50% above the floor/);
  assert.equal(calls, 1); // cached
});

test('createFloor falls back to the USDG pool when the ETH pool is empty', async () => {
  const rpc = async (_m, [call]) => (call.data.slice(10, 74).endsWith('0'.repeat(40))
    ? '0x' + w(0) + w(0) + w(0)
    : '0x' + w(0) + w(sqrtAt(-276000)) + w(10n ** 27n));
  const f = await createFloor({ rpc, token: TOKEN }).load();
  assert.equal(f.quote, 'USDG');
  assert.ok(f.priceUsd > 0);
});

test('createFloor returns null when nothing can be read', async () => {
  const floor = createFloor({ rpc: async () => '0x', token: TOKEN });
  assert.equal(await floor.text(), null);
});

test('createFloor uses fobo floor API when a key is set', async () => {
  let seen = null;
  const fetch = async (url, init) => { seen = { url, auth: init.headers.authorization }; return { ok: true, json: async () => ({ pair: { symbol: 'ETH' }, floorPrice: { quote: '0.000000026', usd: '0.0000366587' }, floorMcapUsd: '36658.71', floorQuote: '5.2586', priceUsd: '0.0000406530', aboveFloorPct: '10.8959' }) }; };
  const rpc = async () => { throw new Error('should not read the chain'); };
  const html = await createFloor({ rpc, token: TOKEN, apiKey: 'k', fetch }).text();
  assert.equal(seen.url, `https://fobo.fun/api/v1/tokens/${TOKEN}/floor`);
  assert.equal(seen.auth, 'Bearer k');
  assert.match(html, /Floor price: <b>\$0\.00003666<\/b>/);
  assert.match(html, /Floor market cap: <b>\$36\.7K<\/b>/);
  assert.match(html, /Backing the floor: <b>5\.259 ETH<\/b>/);
  assert.match(html, /\+11% above the floor/);
});

test('createFloor falls back to the chain when the API fails', async () => {
  const fetch = async () => ({ ok: false, status: 503 });
  const rpc = async () => '0x' + w(200000) + w(sqrtAt(200000)) + w(10n ** 27n);
  const f = await createFloor({ rpc, token: TOKEN, apiKey: 'k', fetch, ethUsd: async () => 3000 }).load();
  assert.equal(f.quote, 'ETH');
  assert.ok(f.priceUsd > 0);
});

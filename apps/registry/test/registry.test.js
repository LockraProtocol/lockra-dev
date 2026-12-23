import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { secp256k1 } from '../vendor/curves/secp256k1.js';
import { keccak_256 } from '../vendor/hashes/sha3.js';
import { createRegistry, actionMessage, recoverSigner, cleanProject, status, badgeSvg, slugify, pendingReview } from '../src/registry.js';
import { createApp } from '../src/server.js';

const enc = new TextEncoder();
const hex = (u) => [...u].map((b) => b.toString(16).padStart(2, '0')).join('');
function wallet(seed) {
  const priv = keccak_256(enc.encode(seed));
  const addr = '0x' + hex(keccak_256(secp256k1.getPublicKey(priv, false).slice(1)).slice(-20));
  const sign = (msg) => { const m = enc.encode(msg); const h = keccak_256(new Uint8Array([...enc.encode(`\x19Ethereum Signed Message:\n${m.length}`), ...m])); const s = secp256k1.sign(h, priv); return '0x' + hex(s.toCompactRawBytes()) + (27 + s.recovery).toString(16); };
  return { addr, sign };
}
const memStore = () => { const d = { projects: {} }; return { load: async () => d, save: async () => {} }; };
const memImages = () => ({ save: async (n) => `${n}.png`, read: async () => null });
const signed = (w, action, slug, t = new Date().toISOString()) => ({ wallet: w.addr, time: t, signature: w.sign(actionMessage({ action, slug, wallet: w.addr, time: t })) });
const alice = wallet('alice'), bob = wallet('bob');

test('recoverSigner matches personal_sign', () => {
  assert.equal(recoverSigner('hello', alice.sign('hello')), alice.addr);
});

test('create needs a valid signature from the owner and a free name', async () => {
  const r = createRegistry({ store: memStore(), images: memImages() });
  const p = await r.create({ ...signed(alice, 'create', 'flora'), project: { name: 'Flora', ticker: '$flora', links: { x: '@florafobo', website: 'flora.fun' } }, roadmap: [{ title: 'Launch', date: '2026-12' }] });
  assert.equal(p.slug, 'flora'); assert.equal(p.ticker, 'FLORA'); assert.equal(p.owner, alice.addr); assert.equal(p.links.x, 'florafobo'); assert.equal(p.links.website, 'https://flora.fun');
  assert.match(p.code, /^lockra-[0-9a-f]{10}$/);
  await assert.rejects(r.create({ ...signed(bob, 'create', 'flora'), project: { name: 'Flora' } }), /taken/);
  const bad = signed(alice, 'create', 'other'); await assert.rejects(r.create({ ...bad, wallet: bob.addr, project: { name: 'Other' } }), /does not match/);
  const old = signed(alice, 'create', 'late', new Date(Date.now() - 3600_000).toISOString()); await assert.rejects(r.create({ ...old, project: { name: 'Late' } }), /expired/);
});

test('only the owner can update; roadmap steps are append-only and logged', async () => {
  const r = createRegistry({ store: memStore(), images: memImages() });
  await r.create({ ...signed(alice, 'create', 'qrack'), project: { name: 'QRACK' }, roadmap: [{ title: 'Scanner' }] });
  await assert.rejects(r.update('qrack', { ...signed(bob, 'update', 'qrack'), project: { name: 'Hacked' } }), /Only the owner/);
  const p = await r.update('qrack', { ...signed(alice, 'update', 'qrack'), addSteps: [{ title: 'Lab', date: '2027-01' }, { title: 'Secret', sealed: 'tlock-token', at: 1893456000 }], doneSteps: [0] });
  assert.equal(p.roadmap.length, 3); assert.ok(p.roadmap[0].done); assert.equal(p.roadmap[2].text, ''); assert.equal(p.roadmap[2].sealed, 'tlock-token');
  assert.ok(p.history.some((h) => /Roadmap step added: Lab/.test(h.what)));
});

test('token is verified only when the owner wallet created the contract', async () => {
  const ca = '0x' + '1'.repeat(40);
  const fetch = async (u) => ({ ok: true, status: 200, text: async () => JSON.stringify(u.includes('/addresses/') ? { is_contract: true, creation_transaction_hash: '0xabc' } : { from: { hash: alice.addr } }) });
  const r = createRegistry({ store: memStore(), images: memImages(), fetch });
  await r.create({ ...signed(alice, 'create', 'wanted'), project: { name: 'WANTED', ca } });
  const p = await r.verifyToken('wanted'); assert.ok(p.checks.token); assert.equal(p.creator, alice.addr);
  await r.create({ ...signed(bob, 'create', 'fake'), project: { name: 'Fake', ca } });
  await assert.rejects(r.verifyToken('fake'), /created by 0x/);
});

test('website is verified by the well-known file or the meta tag', async () => {
  let served = '';
  const fetch = async (u) => ({ ok: true, text: async () => (u.endsWith('lockra-verify.txt') ? '' : served) });
  const r = createRegistry({ store: memStore(), images: memImages(), fetch });
  const c = await r.create({ ...signed(alice, 'create', 'site'), project: { name: 'Site', links: { website: 'https://site.xyz' } } });
  await assert.rejects(r.verifyWebsite('site'), /could not find/);
  served = `<head><meta name="lockra-verify" content="${c.code}"></head>`;
  assert.ok((await r.verifyWebsite('site')).checks.website);
});

test('badge needs an owner proof plus a social, and can be revoked', async () => {
  const r = createRegistry({ store: memStore(), images: memImages(), fetch: async () => ({ ok: true, text: async () => 'x' }) });
  const p = await r.create({ ...signed(alice, 'create', 'badge'), project: { name: 'Badge', links: { x: 'badge' } } });
  p.checks.website = 1; assert.equal(status(p).verified, false);
  await r.admin('badge', { check: 'x' }); assert.equal(status(p).verified, true);
  assert.match(badgeSvg(p), /VERIFIED/);
  await r.admin('badge', { revoke: 'Rugged' }); assert.equal(status(p).verified, false); assert.match(badgeSvg(p), /REVOKED/);
});

test('review and approvals only count once', async () => {
  const t0 = Date.now(); let t = t0; const r = createRegistry({ store: memStore(), images: memImages(), now: () => t });
  const p = await r.create({ ...signed(alice, 'create', 'once'), project: { name: 'Once', links: { x: 'once', telegram: 'oncetg' } } });
  await r.requestReview('once', signed(alice, 'review', 'once'));
  assert.deepEqual(pendingReview(p), { at: t0, x: true, telegram: true });
  await assert.rejects(r.requestReview('once', signed(alice, 'review', 'once')), /Already sent/);
  await r.admin('once', { check: 'x' }); const first = p.checks.x; const logs = p.history.length;
  t = t0 + 5000; await r.admin('once', { check: 'x' });
  assert.equal(p.checks.x, first); assert.equal(p.history.length, logs);
  assert.deepEqual(pendingReview(p), { at: t0, x: false, telegram: true });
  await r.admin('once', { check: 'telegram' }); assert.equal(pendingReview(p), null);
  await assert.rejects(r.requestReview('once', signed(alice, 'review', 'once')), /already approved/);
});

test('cleanProject rejects bad input and slugify is safe', () => {
  assert.throws(() => cleanProject({ name: 'x' }), /name/);
  assert.throws(() => cleanProject({ name: 'Ok', ca: '0x123' }), /contract/);
  assert.equal(slugify('My Cool Token!!'), 'my-cool-token');
});

test('HTTP API: create, read, list, admin guarded', async () => {
  const registry = createRegistry({ store: memStore(), images: memImages() });
  const srv = createServer(createApp({ registry, images: memImages(), adminKey: 'k'.repeat(20) })).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (path, body, h = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(body) });
  try {
    const r1 = await post('/api/projects', { ...signed(alice, 'create', 'lockra'), project: { name: 'LOCKRA', links: { x: 'LockraRH' } } });
    assert.equal(r1.status, 201);
    assert.equal((await (await fetch(base + '/api/projects/lockra')).json()).name, 'LOCKRA');
    assert.equal((await post('/api/admin/lockra', { check: 'x' })).status, 401);
    assert.equal((await post('/api/admin/lockra', { check: 'x' }, { 'x-admin-key': 'k'.repeat(20) })).status, 200);
    assert.equal((await fetch(base + '/api/projects/nope')).status, 404);
    assert.match(await (await fetch(base + '/api/badge/lockra.svg')).text(), /<svg/);
  } finally { srv.close(); }
});

test('token check explains an explorer HTML page instead of a JSON parse error', async () => {
  const fetch = async () => ({ ok: true, status: 200, text: async () => '<!DOCTYPE html><html></html>' });
  const r = createRegistry({ store: memStore(), images: memImages(), fetch });
  await r.create({ ...signed(alice, 'create', 'busy'), project: { name: 'Busy', ca: '0x' + '2'.repeat(40) } });
  await assert.rejects(r.verifyToken('busy'), /explorer is busy/);
});

test('token check can use the creation transaction through the chain RPC', async () => {
  const ca = '0x' + '3'.repeat(40), tx = '0x' + 'a'.repeat(64);
  const pad = (a) => '0x' + '0'.repeat(24) + a.slice(2);
  const fetch = async (u, init) => {
    const { method } = JSON.parse(init.body);
    const result = method === 'eth_getTransactionByHash' ? { from: alice.addr } : { status: '0x1', contractAddress: null, logs: [{ address: ca, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', '0x' + '0'.repeat(64), pad(alice.addr)] }] };
    return { json: async () => ({ result }) };
  };
  const r = createRegistry({ store: memStore(), images: memImages(), fetch, rpcUrl: 'https://rpc' });
  await r.create({ ...signed(alice, 'create', 'rpc'), project: { name: 'Rpc', ca } });
  assert.ok((await r.verifyToken('rpc', { tx })).checks.token);
  await r.create({ ...signed(bob, 'create', 'rpc2'), project: { name: 'Rpc2', ca } });
  await assert.rejects(r.verifyToken('rpc2', { tx }), /created by 0x/);
});

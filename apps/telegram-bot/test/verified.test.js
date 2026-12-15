import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerified } from '../src/verified.js';

const projects = [
  { slug: 'lockra-protocol', name: 'LOCKRA PROTOCOL', ticker: 'LOCKRA', links: { x: 'LockraRH', telegram: 'LockraRH' }, status: { verified: true } },
  { slug: 'pending', name: 'Pending', status: { verified: false } },
  { slug: 'gone', name: 'Gone', status: { verified: true, revoked: { reason: 'x' } } },
  { slug: 'ivy', name: 'IVY <b>', ticker: 'IVY', links: { x: 'ivydotmeme' }, status: { verified: true } },
];
const fetch = async () => ({ ok: true, json: async () => ({ projects }) });

test('lists only verified, non-revoked projects with links', async () => {
  const html = await createVerified({ fetch }).text();
  assert.match(html, /LOCKRA Verified projects<\/b> \(2\)/);
  assert.match(html, /projects\?p=lockra-protocol/);
  assert.match(html, /IVY &lt;b&gt;/);
  assert.doesNotMatch(html, /Pending|Gone/);
  assert.match(html, /lockra\.buzz\/verify/);
});

test('empty registry invites the first project', async () => {
  const html = await createVerified({ fetch: async () => ({ ok: true, json: async () => ({ projects: [] }) }) }).text();
  assert.match(html, /No verified projects yet/);
});

test('/check: verified, pending and unknown contracts', async () => {
  const { createVerified } = await import('../src/verified.js');
  const CA = '0x2fc6de9c65a620f918ca7d1191d3afa495ca2898';
  const db = { [CA]: { slug: 'lockra-protocol', name: 'LOCKRA PROTOCOL', ticker: 'LOCKRA', status: { token: true, website: true, x: true, telegram: true, verified: true } },
    ['0x' + 'a'.repeat(40)]: { slug: 'new', name: 'New', status: { website: true, verified: false } } };
  const fetch = async (url) => { const ca = url.split('/').pop(); return db[ca] ? { ok: true, status: 200, json: async () => db[ca] } : { ok: false, status: 404 }; };
  const v = createVerified({ fetch });
  const a = await v.check(`buy ${CA.toUpperCase().replace('0X', '0x')} now`);
  assert.equal(a.verified, true); assert.match(a.html, /LOCKRA Verified/); assert.match(a.url, /lockra-protocol/);
  const b = await v.check('0x' + 'A'.repeat(40));
  assert.equal(b.verified, false); assert.match(b.html, /in progress/);
  const c = await v.check('0x' + 'b'.repeat(40));
  assert.equal(c.verified, false); assert.match(c.html, /Not LOCKRA Verified/);
  assert.equal(await v.check('hello'), null);
});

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

// LOCKRA Quantum Shield (same format as lockra.buzz): an optional post-quantum inner lock.
//
// A normal capsule is protected by drand's timelock (identity-based encryption on BLS12-381). That is
// safe today, but pairing-based crypto would fall to a large enough quantum computer, so a ciphertext
// harvested now could in theory be read early in the future ("harvest now, decrypt later").
//
// The shield adds an inner layer that only depends on symmetric cryptography, which stays strong
// against quantum attacks (Grover's algorithm at most halves the effective key length, so a 256-bit
// key keeps a 128-bit security margin):
//   - a 256-bit shield key from the browser's CSPRNG (crypto.getRandomValues), never sent anywhere;
//   - HKDF-SHA-256 with a fresh 128-bit salt derives the AES key (RFC 5869);
//   - AES-256-GCM encrypts the payload with a 96-bit random nonce, and binds the capsule's public
//     label and author as associated data, so the inner box cannot be moved to another capsule.
// To read a shielded capsule you need BOTH: the time (drand) AND the shield key.

const enc = new TextEncoder();
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const INFO = enc.encode('LOCKRA Quantum Shield v1');
export const PREFIX = 'LQS1-';

async function check(raw) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  return b64u(h.slice(0, 3)); // 4 characters: catches typos and truncated copies
}

/** A new shield key, e.g. "LQS1-<43 chars>-<4 char checksum>". */
export async function newShieldKey() {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return `${PREFIX}${b64u(raw)}-${await check(raw)}`;
}

/** Parse and verify a shield key. Throws on any typo. */
export async function parseShieldKey(text) {
  const m = /^LQS1-([A-Za-z0-9_-]{43})-([A-Za-z0-9_-]{4})$/.exec(String(text).trim());
  if (!m) throw new Error('That is not a valid shield key.');
  const raw = unb64u(m[1]);
  if (raw.length !== 32 || (await check(raw)) !== m[2]) throw new Error('That shield key has a typo. Check it and try again.');
  return raw;
}

async function aesKey(raw, salt, usage) {
  const ikm = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, ikm, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

/** Encrypt `inner` (JSON-able) under the shield key. `aad` binds the capsule's public label. */
export async function shieldLock(inner, keyText, aad = '') {
  const raw = await parseShieldKey(keyText);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('LQS1|' + aad) }, await aesKey(raw, salt, 'encrypt'), enc.encode(JSON.stringify(inner))));
  raw.fill(0);
  return { v: 1, alg: 'HKDF-SHA256/AES-256-GCM', s: b64u(salt), iv: b64u(iv), ct: b64u(ct) };
}

/** Decrypt a shield box. Throws if the key is wrong or anything was altered. */
export async function shieldUnlock(box, keyText, aad = '') {
  if (!box || box.v !== 1) throw new Error('This capsule uses a newer shield version. Update the page and try again.');
  const raw = await parseShieldKey(keyText);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(box.iv), additionalData: enc.encode('LQS1|' + aad) }, await aesKey(raw, unb64u(box.s), 'decrypt'), unb64u(box.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { throw new Error('Wrong shield key for this capsule.'); }
  finally { raw.fill(0); }
}

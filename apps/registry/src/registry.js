// LOCKRA Verified: a free registry where projects publish their official details and prove they own them.
//
// - Every write is signed by the project's owner wallet (EIP-191), so nobody can edit a project but its owner.
// - The token is verified when the owner wallet is the wallet that created the token contract.
// - The website is verified when it serves the project's code (/.well-known/lockra-verify.txt or a meta tag).
// - X and Telegram are verified by an admin after the code is posted there.
// - Roadmap steps can only be added, never edited or deleted, and each one keeps the time it was added.
//   A step can also be sealed with LOCKRA so its text stays secret until its date.
// Nothing here holds tokens or money: it is a list of facts with signatures and timestamps.

import { secp256k1 } from '../vendor/curves/secp256k1.js';
import { keccak_256 } from '../vendor/hashes/sha3.js';
import { sha256 } from '../vendor/hashes/sha256.js';
import { randomBytes } from 'node:crypto';

const enc = new TextEncoder();
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (h) => Uint8Array.from(String(h).replace(/^0x/, '').match(/../g) || [], (b) => parseInt(b, 16));

/** The wallet that signed `message` with personal_sign. */
export function recoverSigner(message, sigHex) {
  const m = enc.encode(message);
  const h = keccak_256(new Uint8Array([...enc.encode(`\x19Ethereum Signed Message:\n${m.length}`), ...m]));
  const b = bytes(sigHex); if (b.length !== 65) throw new Error('Bad signature.');
  let v = b[64]; if (v >= 27) v -= 27;
  const sig = secp256k1.Signature.fromCompact(b.slice(0, 64)).addRecoveryBit(v);
  return '0x' + hex(keccak_256(sig.recoverPublicKey(h).toRawBytes(false).slice(1)).slice(-20));
}

/** The message a wallet signs for an action. The time must be within 15 minutes. */
export function actionMessage({ action, slug, wallet, time }) {
  return `LOCKRA Verified\n\nAction: ${action}\nProject: ${slug}\nWallet: ${String(wallet).toLowerCase()}\nTime: ${time}\n\nThis signature proves you own this wallet. It is free, sends no transaction and moves no funds.`;
}
export function checkAction({ action, slug, wallet, time, signature }, now = Date.now()) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet || '')) throw new Error('Connect a wallet first.');
  const t = Date.parse(time); if (!t || Math.abs(now - t) > 15 * 60_000) throw new Error('This signature has expired. Sign again.');
  const signer = recoverSigner(actionMessage({ action, slug, wallet, time }), signature);
  if (signer !== wallet.toLowerCase()) throw new Error('The signature does not match the wallet.');
  return signer;
}

export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 40);
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const url = (s) => { s = clean(s, 200); if (!s) return ''; if (!/^https?:\/\//i.test(s)) s = 'https://' + s; try { const u = new URL(s); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href.replace(/\/$/, '') : ''; } catch { return ''; } };
const handle = (s) => { s = clean(s, 120).replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '').replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').split(/[/?#]/)[0]; return /^[A-Za-z0-9_]{2,40}$/.test(s) ? s : ''; };
export const CHAINS = { robinhood: { name: 'Robinhood Chain', explorer: 'https://robinhoodchain.blockscout.com' } };
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const ZERO_TOPIC = '0x' + '0'.repeat(64);

/** Validate the public fields of a project. Throws with a readable message. */
export function cleanProject(p) {
  const out = {
    name: clean(p.name, 40), ticker: clean(p.ticker, 12).replace(/^\$/, '').toUpperCase(), tagline: clean(p.tagline, 120), description: clean(p.description, 1500),
    chain: CHAINS[p.chain] ? p.chain : 'robinhood', ca: clean(p.ca, 42).toLowerCase(),
    links: { website: url(p.links?.website), x: handle(p.links?.x), telegram: handle(p.links?.telegram), discord: url(p.links?.discord) },
    launch: p.launch ? { at: Number(p.launch.at) || 0, sealed: clean(p.launch.sealed, 4000) } : null,
  };
  if (out.name.length < 2) throw new Error('Give the project a name.');
  if (out.ca && !/^0x[0-9a-f]{40}$/.test(out.ca)) throw new Error('That contract address does not look right.');
  if (out.launch && (!out.launch.sealed || !out.launch.at)) out.launch = null;
  return out;
}
export function cleanStep(s, now = Date.now()) {
  const step = { title: clean(s.title, 80), date: clean(s.date, 10), text: clean(s.text, 600), sealed: clean(s.sealed, 4000), at: Number(s.at) || 0, addedAt: now, done: false };
  if (!step.title) throw new Error('Every roadmap step needs a title.');
  if (step.date && !/^\d{4}-\d{2}(-\d{2})?$/.test(step.date)) throw new Error('Roadmap dates look like 2027-03 or 2027-03-15.');
  if (step.sealed) { step.text = ''; if (!step.at) throw new Error('A sealed step needs its unlock time.'); }
  return step;
}

/** A stable fingerprint of what a project has published, so anyone can compare snapshots. */
export function fingerprint(p) {
  const pub = { name: p.name, ticker: p.ticker, chain: p.chain, ca: p.ca, owner: p.owner, links: p.links, roadmap: p.roadmap.map(({ title, date, text, sealed, addedAt }) => ({ title, date, text, sealed, addedAt })), createdAt: p.createdAt };
  return '0x' + hex(sha256(enc.encode(JSON.stringify(pub))));
}

/** Verification status: which checks passed, and the overall badge. */
export function status(p) {
  const c = p.checks || {};
  const owner = !!c.token || !!c.website;
  const social = !!c.x || !!c.telegram;
  return { token: !!c.token, website: !!c.website, x: !!c.x, telegram: !!c.telegram, verified: !p.revoked && owner && social, revoked: p.revoked || null };
}

/** Which X / Telegram reviews are still waiting for LOCKRA. */
export function pendingReview(p) {
  const r = p.review; const c = p.checks || {};
  if (!r) return null;
  const x = !!r.x && !c.x, telegram = !!r.telegram && !c.telegram;
  return x || telegram ? { at: r.at, x, telegram } : null;
}

/** Public view: never the internals. */
export function publicView(p, base = '') {
  const img = (k) => (p.images?.[k] ? `${base}/img/${p.images[k]}` : null);
  return {
    slug: p.slug, name: p.name, ticker: p.ticker, tagline: p.tagline, description: p.description, chain: p.chain, ca: p.ca, owner: p.owner,
    links: p.links, logo: img('logo'), banner: img('banner'), roadmap: p.roadmap, launch: p.launch, code: p.code,
    status: status(p), review: pendingReview(p), createdAt: p.createdAt, updatedAt: p.updatedAt, history: p.history.slice(-30), fingerprint: fingerprint(p), creator: p.creator || null,
  };
}
export const summary = (p, base) => { const v = publicView(p, base); return { slug: v.slug, name: v.name, ticker: v.ticker, tagline: v.tagline, logo: v.logo, status: v.status, ca: v.ca, createdAt: v.createdAt }; };

export function newCode() { return 'lockra-' + randomBytes(5).toString('hex'); }

/**
 * The registry over a store { load(): Promise<{projects}>, save(): Promise }.
 * @param {{ store, fetch?: Function, now?: Function, images?: { save(name, dataUrl): Promise<string> } }} o
 */
export function createRegistry(o) {
  const now = o.now || Date.now;
  const doFetch = o.fetch || globalThis.fetch;
  async function all() { return (await o.store.load()).projects; }
  async function get(slug) { const p = (await all())[slug]; if (!p) throw Object.assign(new Error('Project not found.'), { status: 404 }); return p; }
  function own(p, req) { const w = checkAction({ ...req, slug: p.slug }, now()); if (w !== p.owner) throw Object.assign(new Error('Only the owner wallet can change this project.'), { status: 403 }); }
  const log = (p, what) => { p.history.push({ at: now(), what }); p.updatedAt = now(); };

  async function create(req) {
    const fields = cleanProject(req.project || {});
    const slug = slugify(req.slug || fields.name);
    if (slug.length < 2) throw new Error('Pick a longer name.');
    const wallet = checkAction({ ...req, action: 'create', slug }, now());
    const db = await o.store.load();
    if (db.projects[slug]) throw Object.assign(new Error('That name is taken. Try another one.'), { status: 409 });
    const mine = Object.values(db.projects).filter((p) => p.owner === wallet).length;
    if (mine >= 5) throw new Error('One wallet can register up to 5 projects.');
    const p = { slug, ...fields, owner: wallet, code: newCode(), checks: {}, roadmap: [], images: {}, history: [], createdAt: now(), updatedAt: now(), revoked: null };
    for (const s of (req.roadmap || []).slice(0, 20)) p.roadmap.push(cleanStep(s, now()));
    await saveImages(p, req.images);
    log(p, 'Project registered'); db.projects[slug] = p; await o.store.save();
    return p;
  }
  async function saveImages(p, images = {}) {
    for (const k of ['logo', 'banner']) if (images?.[k]) p.images[k] = await o.images.save(`${p.slug}-${k}-${now().toString(36)}`, images[k]);
  }
  async function update(slug, req) {
    const p = await get(slug); own(p, { ...req, action: 'update' });
    const next = cleanProject({ ...p, ...(req.project || {}), links: { ...p.links, ...(req.project?.links || {}) } });
    for (const k of ['website', 'x', 'telegram']) if (next.links[k] !== p.links[k]) { p.checks[k] = false; log(p, `${k} changed to ${next.links[k] || '(none)'}`); }
    if (next.ca !== p.ca) { if (p.checks.token) throw new Error('The contract address is verified and cannot be changed.'); p.checks.token = false; p.creator = null; log(p, `Contract set to ${next.ca || '(none)'}`); }
    if (next.name !== p.name) log(p, `Renamed to ${next.name}`);
    Object.assign(p, next);
    for (const s of (req.addSteps || []).slice(0, 10)) { if (p.roadmap.length >= 40) break; const st = cleanStep(s, now()); p.roadmap.push(st); log(p, `Roadmap step added: ${st.title}`); }
    for (const i of (req.doneSteps || [])) if (p.roadmap[i] && !p.roadmap[i].done) { p.roadmap[i].done = now(); log(p, `Roadmap step completed: ${p.roadmap[i].title}`); }
    if (req.images) { await saveImages(p, req.images); log(p, 'Images updated'); }
    p.updatedAt = now(); await o.store.save(); return p;
  }

  /** Fetch JSON from the explorer, retrying once; an HTML or error page becomes a clear message instead of a parse error. */
  async function explorerJson(url) {
    for (let i = 0; i < 2; i++) {
      try {
        const r = await doFetch(url, { headers: { accept: 'application/json', 'user-agent': 'LOCKRA-Verified/1.0' }, signal: AbortSignal.timeout(12_000) });
        const text = await r.text();
        if (r.status === 404) throw Object.assign(new Error('The explorer does not know this address yet. Check the contract address and try again.'), { final: true });
        if (r.ok) { try { return JSON.parse(text); } catch { /* HTML page, retry */ } }
      } catch (e) { if (e.final) throw e; }
      await new Promise((res) => setTimeout(res, 1500));
    }
    throw new Error('The explorer is busy right now. Try again in a minute, or prove the website instead.');
  }
  /** Token check: the owner wallet must be the wallet that sent the contract's creation transaction. */
  async function rpc(method, params) {
    const r = await doFetch(o.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12_000) });
    const j = await r.json(); if (j.error) throw new Error(j.error.message || 'RPC error'); return j.result;
  }
  /** Chain proof: the given transaction was sent by the owner and created the token (deploy or first mint from 0x0). */
  async function creatorFromTx(p, txHash) {
    if (!o.rpcUrl || !/^0x[0-9a-f]{64}$/i.test(String(txHash || ''))) return null;
    const [tx, rc] = await Promise.all([rpc('eth_getTransactionByHash', [txHash]), rpc('eth_getTransactionReceipt', [txHash])]);
    if (!tx || !rc || rc.status !== '0x1') return null;
    const ca = p.ca.toLowerCase();
    const created = String(rc.contractAddress || '').toLowerCase() === ca
      || (rc.logs || []).some((l) => String(l.address).toLowerCase() === ca && l.topics?.[0] === TRANSFER && l.topics?.[1] === ZERO_TOPIC);
    return created ? String(tx.from).toLowerCase() : null;
  }
  async function verifyToken(slug, body = {}) {
    const p = await get(slug); if (!p.ca) throw new Error('Add the contract address first.');
    const viaTx = await creatorFromTx(p, body.tx).catch(() => null);
    if (viaTx) {
      p.creator = viaTx; const ok = viaTx === p.owner;
      if (ok && !p.checks.token) { p.checks.token = now(); log(p, 'Token verified: created by the owner wallet'); }
      await o.store.save();
      if (!ok) throw new Error(`This token was created by ${viaTx.slice(0, 6)}…${viaTx.slice(-4)}, not by the owner wallet. Register the project with the wallet that launched the token.`);
      return p;
    }
    const ex = CHAINS[p.chain].explorer;
    const a = await explorerJson(`${ex}/api/v2/addresses/${p.ca}`);
    if (!a?.is_contract) throw new Error('That address is not a contract on ' + CHAINS[p.chain].name + '.');
    let creator = String(a.creator_address_hash || '').toLowerCase();
    if (a.creation_transaction_hash || a.creation_tx_hash) {
      const tx = await explorerJson(`${ex}/api/v2/transactions/${a.creation_transaction_hash || a.creation_tx_hash}`);
      const from = String(tx?.from?.hash || '').toLowerCase(); if (from) creator = from;
    }
    p.creator = creator || null;
    const ok = creator === p.owner;
    if (ok && !p.checks.token) { p.checks.token = now(); log(p, 'Token verified: created by the owner wallet'); }
    await o.store.save();
    if (!ok) throw new Error(`This token was created by ${creator ? creator.slice(0, 6) + '…' + creator.slice(-4) : 'another wallet'}, not by the owner wallet. Register the project with the wallet that launched the token.`);
    return p;
  }
  /** Website check: the site serves the code in /.well-known/lockra-verify.txt or in a <meta name="lockra-verify"> tag. */
  async function verifyWebsite(slug) {
    const p = await get(slug); if (!p.links.website) throw new Error('Add the website first.');
    const origin = new URL(p.links.website).origin;
    const tryGet = async (u) => { try { const r = await doFetch(u, { signal: AbortSignal.timeout(10_000), redirect: 'follow' }); return r.ok ? (await r.text()).slice(0, 300_000) : ''; } catch { return ''; } };
    const file = await tryGet(`${origin}/.well-known/lockra-verify.txt`);
    const page = file.includes(p.code) ? '' : await tryGet(p.links.website);
    const ok = file.includes(p.code) || new RegExp(`<meta[^>]+name=["']lockra-verify["'][^>]+content=["']${p.code}["']`, 'i').test(page) || new RegExp(`<meta[^>]+content=["']${p.code}["'][^>]+name=["']lockra-verify["']`, 'i').test(page);
    if (!ok) throw new Error(`We could not find ${p.code} on ${origin}. Add the file or the meta tag, deploy, then try again.`);
    if (!p.checks.website) { p.checks.website = now(); log(p, `Website verified: ${origin}`); }
    await o.store.save(); return p;
  }
  /** Admin: approve X / Telegram after checking the code is posted, revoke or restore a badge. */
  async function admin(slug, { check, value = true, revoke, restore }) {
    const p = await get(slug);
    if (check && ['x', 'telegram'].includes(check)) {
      const label = check === 'x' ? 'X' : 'Telegram';
      // Approving twice changes nothing: the first approval time and log entry stay.
      if (value && !p.checks[check]) { p.checks[check] = now(); log(p, `${label} verified by LOCKRA`); }
      if (!value && p.checks[check]) { p.checks[check] = false; log(p, `${label} unverified by LOCKRA`); }
      if (p.review) p.review[check] = false;
    }
    if (revoke) { p.revoked = { at: now(), reason: clean(revoke, 200) }; log(p, `Verification revoked: ${p.revoked.reason}`); }
    if (restore) { p.revoked = null; log(p, 'Verification restored'); }
    await o.store.save(); return p;
  }
  /** Mark that the owner asked for an X / Telegram review. */
  async function requestReview(slug, req) {
    const p = await get(slug); own(p, { ...req, action: 'review' });
    const want = { x: !!p.links.x && !p.checks.x, telegram: !!p.links.telegram && !p.checks.telegram };
    if (!want.x && !want.telegram) throw new Error('Your official account is already approved.');
    if (pendingReview(p)) throw new Error('Already sent. LOCKRA is reviewing your post.');
    p.review = { at: now(), x: !!p.links.x && !p.checks.x, telegram: !!p.links.telegram && !p.checks.telegram };
    log(p, 'Asked LOCKRA to review X / Telegram'); await o.store.save(); return p;
  }
  async function list({ q = '', all: everything = false } = {}) {
    const s = String(q).toLowerCase();
    return Object.values(await all())
      .filter((p) => everything || (status(p).verified || p.roadmap.length || p.checks.token || p.checks.website))
      .filter((p) => !s || p.name.toLowerCase().includes(s) || p.ticker.toLowerCase().includes(s) || p.ca === s || p.slug.includes(s))
      .sort((a, b) => Number(status(b).verified) - Number(status(a).verified) || b.updatedAt - a.updatedAt);
  }
  async function byCa(ca) { return Object.values(await all()).find((p) => p.ca === String(ca).toLowerCase()) || null; }

  return { create, update, verifyToken, verifyWebsite, admin, requestReview, list, get, byCa };
}

/** The badge as an SVG, for projects to embed on their site. */
export function badgeSvg(p) {
  const s = status(p);
  const [label, color] = s.revoked ? ['REVOKED', '#e5484d'] : s.verified ? ['VERIFIED', '#5af0d2'] : ['PENDING', '#f2a05a'];
  const name = String(p.name).replace(/[<>&"]/g, '').slice(0, 24);
  const w = 150 + name.length * 7;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="36" viewBox="0 0 ${w} 36" role="img" aria-label="LOCKRA ${label}: ${name}"><rect width="${w}" height="36" rx="10" fill="#0b0f11"/><rect x=".5" y=".5" width="${w - 1}" height="35" rx="9.5" fill="none" stroke="${color}" stroke-opacity=".45"/><circle cx="18" cy="18" r="7" fill="none" stroke="${color}" stroke-width="2"/><path d="M14.6 18.2l2.3 2.3 4.4-4.6" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><text x="32" y="15" fill="#8a9a9a" font-family="Verdana,sans-serif" font-size="9" font-weight="700" letter-spacing="1">LOCKRA ${label}</text><text x="32" y="28" fill="#eef3f2" font-family="Verdana,sans-serif" font-size="12" font-weight="700">${name}</text></svg>`;
}

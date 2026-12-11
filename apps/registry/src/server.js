// HTTP API for LOCKRA Verified. No dependencies: node:http, a JSON file and an image folder on the data volume.
//
//   GET  /health
//   GET  /api/projects?q=           verified and active projects
//   GET  /api/projects/:slug
//   GET  /api/ca/:address           which project registered this contract
//   GET  /api/badge/:slug.svg       embeddable badge
//   GET  /img/:file
//   POST /api/projects              { wallet, time, signature, project, roadmap, images }
//   POST /api/projects/:slug        { wallet, time, signature, project, addSteps, doneSteps, images }
//   POST /api/projects/:slug/verify/token | /verify/website
//   POST /api/projects/:slug/review { wallet, time, signature }
//   POST /api/admin/:slug           header x-admin-key, { check, value, revoke, restore }
//   GET  /api/admin/pending         header x-admin-key

import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { createRegistry, publicView, summary, badgeSvg } from './registry.js';

export function fileStore(path) {
  let data = null; let chain = Promise.resolve();
  return {
    async load() { if (data) return data; try { data = JSON.parse(await readFile(path, 'utf8')); } catch { data = null; } if (!data?.projects) data = { projects: {} }; return data; },
    save() { chain = chain.then(async () => { await mkdir(dirname(path), { recursive: true }); await writeFile(`${path}.tmp`, JSON.stringify(data)); await rename(`${path}.tmp`, path); }); return chain; },
  };
}
const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export function imageDir(dir, maxBytes = 1_500_000) {
  return {
    async save(name, dataUrl) {
      const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
      if (!m) throw new Error('Images must be PNG, JPG or WebP.');
      const buf = Buffer.from(m[2], 'base64'); if (buf.length > maxBytes) throw new Error('That image is too big. Keep it under 1.5 MB.');
      const file = `${name.replace(/[^a-z0-9-]/gi, '')}.${TYPES[m[1]]}`;
      await mkdir(dir, { recursive: true }); await writeFile(join(dir, file), buf); return file;
    },
    async read(file) { if (!/^[a-z0-9-]+\.(png|jpg|webp)$/i.test(file)) return null; try { return await readFile(join(dir, file)); } catch { return null; } },
  };
}

export function createApp({ registry, images, adminKey = '', origins = ['https://lockra.buzz'], publicBase = '' }) {
  const hits = new Map();
  const limited = (ip, max) => { const t = Date.now(), w = (hits.get(ip) || []).filter((x) => t - x < 60_000); w.push(t); hits.set(ip, w); return w.length > max; };
  const isAdmin = (req) => { const k = String(req.headers['x-admin-key'] || ''); return adminKey.length >= 16 && k.length === adminKey.length && timingSafeEqual(Buffer.from(k), Buffer.from(adminKey)); };

  return async function handle(req, res) {
    const origin = req.headers.origin;
    const allow = origins.includes('*') || origins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '');
    if (allow && origin) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin'); res.setHeader('access-control-allow-headers', 'content-type, x-admin-key'); res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS'); }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': code === 200 && type !== 'application/json' ? 'public, max-age=300' : 'no-store', 'x-content-type-options': 'nosniff' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    const fail = (e) => send(e.status || 400, { error: e.message || 'Something went wrong.' });
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const base = publicBase || `https://${req.headers.host}`;
    try {
      const u = new URL(req.url, 'http://x'); const p = u.pathname.split('/').filter(Boolean);
      if (req.method === 'GET') {
        if (limited(ip, 240)) return send(429, { error: 'Too many requests. Slow down a little.' });
        if (u.pathname === '/health') return send(200, { ok: true });
        if (p[0] === 'img' && p[1]) { const b = await images.read(p[1]); if (!b) return send(404, { error: 'Not found' }); res.writeHead(200, { 'content-type': `image/${p[1].endsWith('png') ? 'png' : p[1].endsWith('jpg') ? 'jpeg' : 'webp'}`, 'cache-control': 'public, max-age=31536000, immutable' }); return res.end(b); }
        if (p[0] === 'api' && p[1] === 'projects' && !p[2]) return send(200, { projects: (await registry.list({ q: u.searchParams.get('q') || '' })).slice(0, 200).map((x) => summary(x, base)) });
        if (p[0] === 'api' && p[1] === 'projects' && p[2]) return send(200, publicView(await registry.get(p[2]), base));
        if (p[0] === 'api' && p[1] === 'ca' && p[2]) { const x = await registry.byCa(p[2]); return x ? send(200, summary(x, base)) : send(404, { error: 'No project has registered this contract yet.' }); }
        if (p[0] === 'api' && p[1] === 'badge' && p[2]) return send(200, badgeSvg(await registry.get(p[2].replace(/\.svg$/, ''))), 'image/svg+xml');
        if (p[0] === 'api' && p[1] === 'admin' && p[2] === 'pending') { if (!isAdmin(req)) return send(401, { error: 'Admin only.' }); return send(200, { projects: (await registry.list({ all: true })).filter((x) => x.review && (x.review.x || x.review.telegram)).map((x) => publicView(x, base)) }); }
        return send(404, { error: 'Not found' });
      }
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
      if (limited(ip, 30)) return send(429, { error: 'Too many requests. Wait a minute.' });
      const body = await readBody(req, 6_000_000);
      if (p[0] === 'api' && p[1] === 'projects' && !p[2]) return send(201, publicView(await registry.create(body), base));
      if (p[0] === 'api' && p[1] === 'projects' && p[2] && p[3] === 'verify' && p[4] === 'token') return send(200, publicView(await registry.verifyToken(p[2], body), base));
      if (p[0] === 'api' && p[1] === 'projects' && p[2] && p[3] === 'verify' && p[4] === 'website') return send(200, publicView(await registry.verifyWebsite(p[2]), base));
      if (p[0] === 'api' && p[1] === 'projects' && p[2] && p[3] === 'review') return send(200, publicView(await registry.requestReview(p[2], body), base));
      if (p[0] === 'api' && p[1] === 'projects' && p[2] && !p[3]) return send(200, publicView(await registry.update(p[2], body), base));
      if (p[0] === 'api' && p[1] === 'admin' && p[2]) { if (!isAdmin(req)) return send(401, { error: 'Admin only.' }); return send(200, publicView(await registry.admin(p[2], body), base)); }
      return send(404, { error: 'Not found' });
    } catch (e) { return fail(e); }
  };
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(Object.assign(new Error('Request too large.'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Invalid JSON.')); } });
    req.on('error', reject);
  });
}

// Started directly: node src/server.js
if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.env.DATA_DIR || '/data';
  const registry = createRegistry({ rpcUrl: process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com', store: fileStore(join(dir, 'registry.json')), images: imageDir(join(dir, 'img')) });
  const app = createApp({ registry, images: imageDir(join(dir, 'img')), adminKey: process.env.ADMIN_KEY || '', origins: (process.env.ALLOWED_ORIGINS || 'https://lockra.buzz').split(',').map((s) => s.trim()), publicBase: process.env.PUBLIC_URL || '' });
  const port = Number(process.env.PORT || 8080);
  createServer(app).listen(port, () => console.log(`LOCKRA Verified registry on :${port}`));
}

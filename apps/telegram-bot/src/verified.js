// /verified: list every LOCKRA Verified project, read from the public registry API.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createVerified({ api = 'https://lockra.buzz', site = 'https://lockra.buzz', fetch: doFetch = fetch, now = Date.now, ttl = 60_000 } = {}) {
  let cache = null;
  async function projects() {
    if (cache && now() - cache.at < ttl) return cache.list;
    const r = await doFetch(`${api.replace(/\/$/, '')}/api/projects`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`registry ${r.status}`);
    const list = ((await r.json()).projects || []).filter((p) => p.status?.verified && !p.status?.revoked);
    cache = { at: now(), list };
    return list;
  }
  async function text() {
    const list = await projects();
    const head = `🛡️ <b>LOCKRA Verified projects</b> (${list.length})\n`;
    if (!list.length) return `${head}\nNo verified projects yet. Be the first one: ${site}/verify`;
    const rows = list.map((p) => {
      const links = [p.links?.x && `<a href="https://x.com/${esc(p.links.x)}">X</a>`, p.links?.telegram && `<a href="https://t.me/${esc(p.links.telegram)}">TG</a>`].filter(Boolean).join(' · ');
      return `✅ <a href="${site}/projects?p=${encodeURIComponent(p.slug)}"><b>${esc(p.name)}</b></a>${p.ticker ? ` $${esc(p.ticker)}` : ''}${links ? `  ${links}` : ''}`;
    });
    return `${head}\n${rows.join('\n')}\n\nCheck any CA before you buy: ${site}/projects\nGet your project verified, free: ${site}/verify\n\n<i>Verified identity, not an endorsement. DYOR.</i>`;
  }
  /** /check: look up one contract address in the registry. */
  async function check(input) {
    const ca = String(input || '').match(/0x[a-fA-F0-9]{40}/)?.[0];
    if (!ca) return null;
    const short = `${ca.slice(0, 6)}…${ca.slice(-4)}`;
    const r = await doFetch(`${api.replace(/\/$/, '')}/api/ca/${ca.toLowerCase()}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404) return { verified: false, html: `⚠️ <b>Not LOCKRA Verified</b>\n<code>${short}</code>\n\nNo project has verified this contract with LOCKRA yet. That does not mean it is a scam, it means nobody has proven who is behind it.\n\n<b>Be careful before you buy. DYOR.</b>` };
    if (!r.ok) throw new Error(`registry ${r.status}`);
    const p = await r.json(); const s = p.status || {};
    const url = `${site}/projects?p=${encodeURIComponent(p.slug)}`;
    const name = `<b>${esc(p.name)}</b>${p.ticker ? ` $${esc(p.ticker)}` : ''}`;
    const tick = (ok, label) => `${ok ? '✅' : '▫️'} ${label}`;
    const checks = [tick(s.token, 'Contract created by the owner wallet'), tick(s.website, 'Website proven'), tick(s.x, 'X account checked'), tick(s.telegram, 'Telegram checked')].join('\n');
    if (s.revoked) return { verified: false, url, html: `⛔ <b>Verification REVOKED</b>\n${name}\n<code>${short}</code>\n\nLOCKRA removed this project's badge. Be very careful.` };
    if (s.verified) return { verified: true, url, html: `🛡️ <b>LOCKRA Verified</b>\n${name}\n<code>${short}</code>\n\n${checks}\n\n<i>Verified identity, not an endorsement. DYOR.</i>` };
    return { verified: false, url, html: `⏳ <b>Verification in progress</b>\n${name}\n<code>${short}</code>\n\n${checks}\n\nThis project registered with LOCKRA but has not finished verifying yet. DYOR.` };
  }
  return { projects, text, check };
}

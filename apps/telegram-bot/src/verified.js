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
  return { projects, text };
}

// Burn leaderboard: who has burned the most $LOCKRA. Built from the explorer's history of transfers
// to the dead address, so it covers every burn ever made and needs no state of its own.
// /burners shows the all-time board and this week's; every Sunday evening (CET) the bot posts the
// week's top burners to the group. Fee burns from contracts such as the Arena are kept out of the
// ranking and shown as their own line.

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export const DEAD = '0x000000000000000000000000000000000000dead';
const DAY = 86_400_000;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;

/** 1234567000000000000000000n → "1,234,567" (2 decimals below 1,000). */
export function fmt(units, decimals = 18) {
  const base = 10n ** BigInt(decimals);
  const whole = (units / base).toLocaleString('en-US');
  const frac = ((units % base) * 100n / base).toString().padStart(2, '0').replace(/0+$/, '');
  return frac && units < 1000n * base ? `${whole}.${frac}` : whole;
}

/** Turn explorer transfer items into burns: { from, amount, ms }. Skips anything not sent to the dead address. */
export function parseItems(items, token) {
  const t = token.toLowerCase();
  const out = [];
  for (const i of items || []) {
    const to = String(i?.to?.hash || '').toLowerCase();
    const tok = String(i?.token?.address_hash || i?.token?.address || '').toLowerCase();
    if (to !== DEAD || (tok && tok !== t)) continue;
    const from = String(i?.from?.hash || '').toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(from)) continue;
    let amount; try { amount = BigInt(i?.total?.value ?? '0'); } catch { continue; }
    if (amount <= 0n) continue;
    out.push({ from, amount, ms: Date.parse(i.timestamp) || 0, tx: i.transaction_hash || i.tx_hash || '' });
  }
  return out;
}

/** Rank burns by total amount, from `sinceMs` on. `contracts` are reported apart from the ranking. */
export function rank(burns, { sinceMs = 0, contracts = [] } = {}) {
  const skip = new Set(contracts.map((a) => a.toLowerCase()));
  const by = new Map();
  let total = 0n; let fees = 0n;
  for (const b of burns) {
    if (b.ms < sinceMs) continue;
    total += b.amount;
    if (skip.has(b.from)) { fees += b.amount; continue; }
    const r = by.get(b.from) || { address: b.from, amount: 0n, count: 0 };
    r.amount += b.amount; r.count += 1; by.set(b.from, r);
  }
  const rows = [...by.values()].sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : b.count - a.count));
  return { rows, total, fees, burners: rows.length };
}

/** Start of the current week (Monday 00:00 CET) for a timestamp. */
export function weekStart(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'CET', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const back = (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday) * DAY) + (+p.hour * 3_600_000) + (+p.minute * 60_000);
  return Math.floor((ms - back) / 60_000) * 60_000;
}

/**
 * @param {{ explorer: string, token: string, contracts?: string[], fetch?: Function, now?: Function, cacheMs?: number, maxPages?: number, symbol?: string, log?: Function }} o
 */
export function createBurners(o) {
  const doFetch = o.fetch || globalThis.fetch;
  const now = o.now || Date.now;
  const symbol = o.symbol || '$LOCKRA';
  const contracts = (o.contracts || []).filter(Boolean);
  const link = (a) => (o.explorer ? `<a href="${o.explorer}/address/${a}">${short(a)}</a>` : `<code>${short(a)}</code>`);
  let cache = null; let at = 0; let loading = null;

  async function load() {
    if (cache && now() - at < (o.cacheMs ?? 300_000)) return cache;
    if (loading) return loading;
    loading = (async () => {
      const burns = [];
      let params = '';
      for (let page = 0; page < (o.maxPages || 100); page++) {
        const url = `${o.explorer}/api/v2/addresses/${DEAD}/token-transfers?type=ERC-20&filter=to&token=${o.token}${params}`;
        const r = await doFetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; LockraBot/1.0; +https://lockra.buzz)' }, signal: AbortSignal.timeout(15_000) });
        if (!r.ok) throw new Error(`explorer ${r.status}`);
        const j = await r.json();
        burns.push(...parseItems(j.items, o.token));
        if (!j.next_page_params) break;
        params = '&' + new URLSearchParams(Object.entries(j.next_page_params).map(([k, v]) => [k, String(v)])).toString();
      }
      cache = burns; at = now();
      return burns;
    })().finally(() => { loading = null; });
    return loading;
  }

  const lines = (rows, n) => rows.slice(0, n).map((r, i) => `${medal(i)} ${link(r.address)} · <b>${fmt(r.amount)}</b>${r.count > 1 ? ` <i>(${r.count} burns)</i>` : ''}`);

  /** The /burners reply: all-time top 10 and this week's top 3. */
  async function board() {
    const burns = await load();
    const all = rank(burns, { contracts });
    const week = rank(burns, { contracts, sinceMs: weekStart(now()) });
    return [
      `🔥 <b>${symbol} Burners</b>`, '',
      `Total burned: <b>${fmt(all.total)} ${symbol}</b> by ${all.burners} wallet${all.burners === 1 ? '' : 's'}`,
      all.fees > 0n ? `⚔️ Arena fees: ${fmt(all.fees)} ${symbol}` : null,
      '', '<b>All time</b>',
      ...(all.rows.length ? lines(all.rows, 10) : ['No burns yet. Be the first! 🔥']),
      '', '<b>This week</b>',
      ...(week.rows.length ? lines(week.rows, 3) : ['Nobody has burned this week yet. Your name could be here. 👀']),
    ].filter((l) => l != null).join('\n');
  }

  /** The Sunday post: the last 7 days. Returns null when nobody burned. */
  async function weekly() {
    const burns = await load();
    const w = rank(burns, { contracts, sinceMs: now() - 7 * DAY });
    if (!w.total) return null;
    return [
      `🔥 <b>Top ${symbol} burners of the week</b>`, '',
      ...(w.rows.length ? lines(w.rows, 5) : []),
      '', `This week: <b>${fmt(w.total)} ${symbol}</b> burned forever${w.fees > 0n ? `, ${fmt(w.fees)} of it by Arena fees ⚔️` : ''}.`,
      'Every burn makes $LOCKRA scarcer. See you on the board next week. 👀',
    ].join('\n');
  }

  /** Numbers for /stats: burned this week and the all-time top burner. */
  async function summary() {
    const burns = await load();
    const all = rank(burns, { contracts });
    const week = rank(burns, { contracts, sinceMs: weekStart(now()) });
    return { week: week.total, burners: all.burners, top: all.rows[0] || null };
  }

  return { load, board, weekly, summary };
}

/** Tiny JSON file remembering the last week posted, so a restart never posts twice. */
export function burnersFile(path) {
  return {
    async load() { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return {}; } },
    async save(d) { await mkdir(dirname(path), { recursive: true }); await writeFile(`${path}.tmp`, JSON.stringify(d)); await rename(`${path}.tmp`, path); },
  };
}

/** True from Sunday `hour`:00 CET until the end of Sunday. */
export function isPostTime(ms, hour = 20) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'CET', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return p.weekday === 'Sun' && +p.hour >= hour;
}

/** Posts `burners.weekly()` to every chat once per week, on Sunday evening. */
export async function runWeekly({ burners, file, chats, send, now = Date.now, hour = 20, signal, intervalMs = 60_000, log = () => {} }) {
  while (!signal?.aborted) {
    try {
      const t = now();
      const key = new Date(weekStart(t)).toISOString().slice(0, 10);
      if (isPostTime(t, hour)) {
        const d = await file.load();
        if (d.posted !== key) {
          const html = await burners.weekly();
          if (html) for (const chat of chats) await send(chat, html).catch((e) => log(`burners post to ${chat} failed: ${e.message}`));
          await file.save({ posted: key });
        }
      }
    } catch (e) { log(`burners: ${e.message}`); }
    await new Promise((res) => { const tm = setTimeout(res, intervalMs); signal?.addEventListener('abort', () => { clearTimeout(tm); res(); }, { once: true }); });
  }
}

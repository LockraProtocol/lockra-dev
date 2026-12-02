// The 2027 Capsule: anyone seals a short message in a private chat with the bot, locked to the
// same moment (New Year 2027). The group sees a running count, and at midnight the bot opens
// every capsule live in the group and sends each author their own reveal.
//
// Capsules are kept in a small JSON file. Every capsule is a normal LOCKRA link, so even if the
// file were lost, each author still has their link and can open it on lockra.buzz.

import { seal, open } from 'lockra-sdk';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export const NEW_YEAR = Date.parse('2027-01-01T00:00:00Z');
export const MILESTONES = [10, 25, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Days, hours and minutes left, e.g. "29d 13h 44m". */
export function countdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
  return [d && `${d}d`, (d || h) && `${h}h`, `${m}m`].filter(Boolean).join(' ');
}

/** Group revealed capsules into Telegram messages under the 4096 character limit. */
export function batches(entries, max = 3800) {
  const out = []; let cur = '';
  for (const e of entries) {
    if (cur && cur.length + e.length + 2 > max) { out.push(cur); cur = ''; }
    cur += (cur ? '\n\n' : '') + e;
  }
  if (cur) out.push(cur);
  return out;
}

/** JSON file with { capsules: [...], intro: bool, posted: [milestones] }. */
export function newYearFile(path) {
  let data = null; let chain = Promise.resolve();
  return {
    async load() {
      if (data) return data;
      try { data = JSON.parse(await readFile(path, 'utf8')); } catch { data = null; }
      if (!data || !Array.isArray(data.capsules)) data = { capsules: [], intro: false, posted: [] };
      return data;
    },
    save() {
      chain = chain.then(async () => { await mkdir(dirname(path), { recursive: true }); await writeFile(`${path}.tmp`, JSON.stringify(data)); await rename(`${path}.tmp`, path); });
      return chain;
    },
  };
}
export function memoryNewYearFile() { const d = { capsules: [], intro: false, posted: [] }; return { load: async () => d, save: async () => {} }; }

/**
 * @param {{ call: Function, file: object, chats: string[], username: string, at?: number, now?: () => number,
 *   sdkOptions?: object, maxPerUser?: number, site?: string, log?: Function, sealFn?: Function, openFn?: Function, pause?: number }} o
 */
export function createNewYear(o) {
  const at = o.at ?? NEW_YEAR;
  const now = o.now || Date.now;
  const log = o.log || (() => {});
  const site = o.site || 'https://lockra.buzz/2027';
  const max = o.maxPerUser ?? 3;
  const doSeal = o.sealFn || seal;
  const doOpen = o.openFn || open;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const pause = o.pause ?? 3500;
  const year = new Date(at).getUTCFullYear();
  const dm = `https://t.me/${o.username}?start=y${year}`;
  const buttons = () => ({ inline_keyboard: [[{ text: `🔒 Seal my ${year} capsule`, url: dm }], [{ text: '🎆 Countdown', url: site }]] });

  async function status() {
    const d = await o.file.load();
    const n = d.capsules.length + (d.opened || 0);
    if (now() >= at) return { text: `🎆 <b>Happy ${year}!</b>\n\nThe ${year} capsules are open${n ? `: ${n} message${n === 1 ? '' : 's'} sealed by this community` : ''}.`, markup: { inline_keyboard: [[{ text: 'Open a capsule', url: 'https://lockra.buzz/open' }]] } };
    return {
      text: [
        `🎆 <b>The ${year} Capsule</b>`, '',
        `Seal a message for ${year}: a prediction, your goals or a note to your future self.`,
        `Every capsule opens at the same moment, <b>January 1, ${year} · 00:00 UTC</b>. Nobody can read it before. Not even you.`, '',
        `⏳ Opens in <b>${countdown(at - now())}</b>`,
        `🔒 Capsules sealed here: <b>${n}</b>`, '',
        `At midnight I open them all, live, right here. 👀`,
      ].join('\n'),
      markup: buttons(),
    };
  }

  /** In a private chat: seal `message` for the new year. Returns the reply text and buttons. */
  async function sealFor(msg, message) {
    if (now() >= at - 60_000) return { text: `⏰ Too late, ${year} is here! Seal a normal capsule with /seal.` };
    if (!message) return { text: [`🎆 <b>Seal your ${year} capsule</b>`, '', 'Send it like this:', `<code>/${year} BTC ends ${year} above 200k. Also: I finally run that marathon.</code>`, '', `It opens on January 1, ${year} at 00:00 UTC, and I reveal it live in the LOCKRA group. Up to ${max} per person, 280 characters each.`].join('\n') };
    if (message.length > 280) return { text: 'Keep it short: 280 characters at most.' };
    const d = await o.file.load();
    const uid = msg.from?.id ?? msg.chat.id;
    const mine = d.capsules.filter((c) => c.byId === uid).length;
    if (mine >= max) return { text: `You already sealed ${max} capsules for ${year}. See you at midnight! 🎆` };
    const by = msg.from?.username ? `@${msg.from.username}` : (msg.from?.first_name || '').slice(0, 40);
    const capsule = await doSeal(message, { unlockAt: new Date(at), by, label: `${year} Capsule`, ...(o.sdkOptions || {}) });
    d.capsules.push({ link: capsule.link, by, byId: uid, dm: msg.chat.id, sealedAt: now() });
    await o.file.save();
    const n = d.capsules.length;
    if (MILESTONES.includes(n) && !d.posted.includes(n)) {
      d.posted.push(n); await o.file.save();
      for (const chat of o.chats) {
        await o.call('sendMessage', { chat_id: chat, parse_mode: 'HTML', text: `🎆 <b>${n} capsules sealed for ${year}!</b>\n\nThey all open together at midnight on January 1, and I'll reveal them here. ⏳ ${countdown(at - now())} to go.`, reply_markup: buttons() })
          .catch((e) => log(`newyear milestone to ${chat}: ${e.message}`));
      }
    }
    const share = `https://x.com/intent/tweet?text=${encodeURIComponent(`I just sealed my ${year} capsule 🔒 Nobody can read it until midnight on January 1. Not even me.\n\nSeal yours 👉 ${site}`)}`;
    return {
      text: [
        `🔒 <b>Sealed for ${year}!</b> Capsule #${n}.`, '',
        `It opens on <b>January 1, ${year} · 00:00 UTC</b> (in ${countdown(at - now())}). Nobody can read it before then. Not even you.`,
        'At midnight I reveal it live in the LOCKRA group and send it back to you here.', '',
        `<code>${esc(capsule.link)}</code>`,
      ].join('\n'),
      markup: { inline_keyboard: [[{ text: 'Share on X', url: share }], [{ text: 'Join the group', url: 'https://t.me/LockraRH' }]] },
    };
  }

  /** After midnight: open every capsule, post them in the group in batches and DM each author. */
  async function tick() {
    if (now() < at) return 0;
    const d = await o.file.load();
    if (!d.capsules.length && d.intro) return 0;
    const opened = [];
    for (const c of d.capsules) {
      let r;
      try { r = await doOpen(c.link, o.sdkOptions || {}); } catch (e) { log(`newyear open: ${e.message}`); return 0; } // drand not there yet: next tick
      if (r.status !== 'opened') return 0;
      opened.push({ ...c, message: r.message });
    }
    if (!d.intro) {
      for (const chat of o.chats) {
        await o.call('sendMessage', { chat_id: chat, parse_mode: 'HTML', text: `🎆🎆🎆 <b>HAPPY ${year}!</b> 🎆🎆🎆\n\nThe drand network just published the key. Opening <b>${opened.length}</b> capsule${opened.length === 1 ? '' : 's'} sealed by this community. Nobody has read them until now. 👇` })
          .catch((e) => log(`newyear intro to ${chat}: ${e.message}`));
      }
      d.intro = true; await o.file.save();
    }
    const entries = opened.map((c) => `🔓 <b>${c.by ? esc(c.by) : 'Anonymous'}</b>\n<blockquote>${esc(c.message)}</blockquote>`);
    for (const text of batches(entries)) {
      for (const chat of o.chats) {
        await o.call('sendMessage', { chat_id: chat, parse_mode: 'HTML', text, link_preview_options: { is_disabled: true } }).catch((e) => log(`newyear reveal to ${chat}: ${e.message}`));
      }
      await wait(pause);
    }
    for (const c of opened) {
      await o.call('sendMessage', { chat_id: c.dm, parse_mode: 'HTML', text: `🎆 <b>Happy ${year}!</b> Your capsule just opened:\n\n<blockquote>${esc(c.message)}</blockquote>\n\nSealed ${new Date(c.sealedAt).toUTCString().slice(5, 16)}. Did you call it? 👀` })
        .catch((e) => log(`newyear dm: ${e.message}`));
    }
    d.opened = (d.opened || 0) + opened.length;
    d.capsules = [];
    await o.file.save();
    if (opened.length) {
      for (const chat of o.chats) {
        await o.call('sendMessage', { chat_id: chat, parse_mode: 'HTML', text: `✨ That's all ${opened.length} capsule${opened.length === 1 ? '' : 's'}. Sealed by math, opened by time.\n\nWant to do it again? Seal your next capsule with /seal or on lockra.buzz 🔒` })
          .catch((e) => log(`newyear outro to ${chat}: ${e.message}`));
      }
    }
    return opened.length;
  }

  async function run({ signal, intervalMs = 15_000 } = {}) {
    while (!signal?.aborted) {
      await tick().catch((e) => log(`newyear: ${e.message}`));
      await new Promise((res) => { const t = setTimeout(res, intervalMs); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
    }
  }

  return { status, sealFor, tick, run, year };
}

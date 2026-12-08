// LOCKRA Arena alerts: posts new games, matches and results from the Arena contract to the group,
// and keeps a small all-time board for /arena. Off until ARENA_ADDRESS is set.
//
// /challenge @user 5000 posts a duel call in the group. The challenger opens the game on the website
// (the stake is prefilled); when a game with that stake appears on-chain, the bot replies to the
// challenge with the game link for the rival, and names both players in the result.

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export const TOPICS = {
  created: '0x6200407c0ea392b8107b21a9be480acd41fda186d04bed28cc7da2d4b53d56e2',
  joined: '0x48bba6a72d4a9fae48e2469ce99518c38afec785fa4f3df38a1a76b03a979537',
  revealed: '0xdd17665bf97c2a169e97f4f62f36023bf40807eb797a922864394a910d5c37c8',
  won: '0x73b46393f8abd41012f165e2945572f23f4c636a7d2f7c1f0856718acaa46c6d',
  drawn: '0x4a08cf13c7203fa768acdfaf086e73d97f5f70bc438fd2f9a6c35cb03f3b25c4',
};
const MOVES = ['', '✊ Rock', '✋ Paper', '✌️ Scissors'];

const word = (data, i) => '0x' + data.slice(2 + i * 64, 2 + (i + 1) * 64);
const big = (h) => BigInt(h);
const addr = (topic) => '0x' + topic.slice(-40).toLowerCase();
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ZERO = '0x0000000000000000000000000000000000000000';
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const CHALLENGE_TTL = 2 * 3600_000;

/** 123456000000000000000000n → "123,456" */
export function fmt(units, decimals = 18) {
  const base = 10n ** BigInt(decimals);
  const whole = (units / base).toLocaleString('en-US');
  const frac = ((units % base) * 100n / base).toString().padStart(2, '0').replace(/0+$/, '');
  return frac && units < 1000n * base ? `${whole}.${frac}` : whole;
}

/** "/challenge @user 5000" (or "5k", or a reply to the rival): { to, amount, units } or { error }. */
export function parseChallenge(args, replyTo = null) {
  const parts = String(args || '').trim().split(/\s+/).filter(Boolean);
  const mention = parts.find((p) => /^@[A-Za-z0-9_]{3,32}$/.test(p));
  const num = parts.find((p) => /^\d+(\.\d+)?[km]?$/i.test(p.replace(/,/g, '')));
  const to = mention || (replyTo?.username ? `@${replyTo.username}` : replyTo?.first_name ? String(replyTo.first_name).slice(0, 32) : null);
  if (!to || !num) return { error: 'Challenge someone like this:\n<code>/challenge @username 5000</code>\n\n(or reply to their message with <code>/challenge 5000</code>)' };
  const m = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(num.replace(/,/g, ''));
  const amount = Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] || 1);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9 || !Number.isInteger(amount)) return { error: 'The stake must be a whole number of $LOCKRA, like 5000 or 10k.' };
  return { to, amount, units: BigInt(amount) * 10n ** 18n };
}

/** Turn raw logs into arena events, in chain order. Moves revealed in the same batch are attached to results. */
export function parseLogs(logs) {
  const moves = new Map();
  for (const l of logs) if (l.topics[0] === TOPICS.revealed) {
    const id = String(big(l.topics[1]));
    (moves.get(id) || moves.set(id, {}).get(id))[addr(l.topics[2])] = Number(big(word(l.data, 0)));
  }
  const out = [];
  for (const l of logs) {
    const t = l.topics[0];
    const id = String(big(l.topics[1] || '0x0'));
    const base = { id, tx: l.transactionHash };
    if (t === TOPICS.created) out.push({ ...base, type: 'created', host: addr(l.topics[2]), invited: addr(l.topics[3]), stake: big(word(l.data, 0)) });
    else if (t === TOPICS.joined) out.push({ ...base, type: 'joined', challenger: addr(l.topics[2]), deadline: Number(big(word(l.data, 0))) });
    else if (t === TOPICS.won) out.push({ ...base, type: 'won', winner: addr(l.topics[2]), loser: addr(l.topics[3]), payout: big(word(l.data, 0)), burned: big(word(l.data, 1)), moves: moves.get(id) || {} });
    else if (t === TOPICS.drawn) out.push({ ...base, type: 'drawn', moves: moves.get(id) || {} });
  }
  return out;
}

export function message(ev, { site, explorer, symbol = '$LOCKRA', stakes = new Map(), duels = {} }) {
  const duel = duels[ev.id] ? `${esc(duels[ev.id].from)} vs ${esc(duels[ev.id].to)}` : null;
  const link = (a) => explorer ? `<a href="${explorer}/address/${a}">${short(a)}</a>` : short(a);
  const tx = explorer ? ` · <a href="${explorer}/tx/${ev.tx}">tx</a>` : '';
  const play = { text: '⚔️ Open the Arena', url: `${site}?game=${ev.id}` };
  if (ev.type === 'created') {
    const open = ev.invited === ZERO;
    return {
      html: [`⚔️ <b>New Arena challenge #${ev.id}</b>`, '', `${link(ev.host)} put <b>${fmt(ev.stake)} ${symbol}</b> on the line.`, open ? 'Rock, paper or scissors. Who takes it? 👀' : `Private duel: only ${link(ev.invited)} can accept.`, '', `<i>Moves are sealed until both reveal. Winner takes the pot.</i>${tx}`].join('\n'),
      buttons: [[{ text: open ? '🎮 Accept the challenge' : '👀 Watch the duel', url: `${site}?game=${ev.id}` }]],
    };
  }
  if (ev.type === 'joined') {
    const stake = stakes.get(ev.id);
    return {
      html: [`🤝 <b>Challenge #${ev.id} accepted</b>`, '', `${link(ev.challenger)} stepped into the Arena${stake ? ` with <b>${fmt(stake)} ${symbol}</b>` : ''}.`, 'Both moves are sealed. Reveal time ⏳' + tx].join('\n'),
      buttons: [[play]],
    };
  }
  if (ev.type === 'won') {
    const mw = MOVES[ev.moves[ev.winner]] || '', ml = MOVES[ev.moves[ev.loser]] || '';
    return {
      html: [`🏆 <b>Arena #${ev.id}: we have a winner</b>`, duel ? `⚔️ ${duel}` : null, '', mw && ml ? `${mw} beats ${ml}` : null, `${link(ev.winner)} takes <b>${fmt(ev.payout)} ${symbol}</b>`, ev.burned > 0n ? `🔥 <b>${fmt(ev.burned)} ${symbol}</b> burned forever` : null, tx ? tx.slice(3) : null].filter((l) => l != null).join('\n'),
      buttons: [[{ text: '⚔️ Play in the Arena', url: site }]],
    };
  }
  if (ev.type === 'drawn') {
    const m = Object.values(ev.moves)[0];
    return {
      html: [`🤝 <b>Arena #${ev.id}: draw</b>`, duel ? `⚔️ ${duel}` : null, '', m ? `Both picked ${MOVES[m]}.` : 'Same move on both sides.', 'Each player gets the full stake back. No fee.' + tx].filter((l) => l != null).join('\n'),
      buttons: [[{ text: '⚔️ Rematch in the Arena', url: site }]],
    };
  }
  return null;
}

export function arenaFile(path) {
  let data = null; let chain = Promise.resolve();
  return {
    async load() {
      if (data) return data;
      try { data = JSON.parse(await readFile(path, 'utf8')); } catch { data = null; }
      if (!data || typeof data !== 'object' || !data.players) data = { next: null, games: 0, burned: '0', stakes: {}, players: {} };
      return data;
    },
    save() {
      chain = chain.then(async () => { await mkdir(dirname(path), { recursive: true }); await writeFile(`${path}.tmp`, JSON.stringify(data)); await rename(`${path}.tmp`, path); });
      return chain;
    },
  };
}
export function memoryArenaFile() { const d = { next: null, games: 0, burned: '0', stakes: {}, players: {} }; return { load: async () => d, save: async () => {} }; }

/**
 * @param {{ address: string, rpc: Function, file: object, chats: string[], send: Function, site?: string, explorer?: string, log?: Function, maxRange?: number }} o
 */
export function createArena(o) {
  const site = o.site || 'https://lockra.buzz/arena';
  const log = o.log || (() => {});
  const address = o.address.toLowerCase();

  async function tick() {
    const d = await o.file.load();
    const head = Number(BigInt(await o.rpc('eth_blockNumber', [])));
    if (d.next == null) { d.next = head + 1; await o.file.save(); return 0; } // start from now, no backfill
    if (head < d.next) return 0;
    const to = Math.min(head, d.next + (o.maxRange || 2000) - 1);
    const logs = await o.rpc('eth_getLogs', [{ address, topics: [[TOPICS.created, TOPICS.joined, TOPICS.revealed, TOPICS.won, TOPICS.drawn]], fromBlock: '0x' + d.next.toString(16), toBlock: '0x' + to.toString(16) }]);
    const events = parseLogs(logs);
    const stakes = new Map(Object.entries(d.stakes).map(([k, v]) => [k, BigInt(v)]));
    let sent = 0;
    d.challenges = (d.challenges || []).filter((c) => (o.now || Date.now)() - c.at < CHALLENGE_TTL || c.game);
    d.duels = d.duels || {};
    for (const ev of events) {
      if (ev.type === 'created') {
        stakes.set(ev.id, ev.stake); d.stakes[ev.id] = String(ev.stake);
        const c = d.challenges.find((x) => !x.game && x.stake === String(ev.stake));
        if (c) {
          c.game = ev.id; d.duels[ev.id] = { from: c.from, to: c.to };
          const html = [`⚔️ <b>Duel ready: Arena #${ev.id}</b>`, '', `${esc(c.from)} put <b>${fmt(ev.stake)} $LOCKRA</b> on the line.`, `${esc(c.to)}, it's your move. Accept with the same stake 👇`].join('\n');
          await o.send(c.chat, html, [[{ text: '🎮 Accept the duel', url: `${site}?game=${ev.id}` }]], { reply_parameters: { message_id: c.msgId, allow_sending_without_reply: true } }).catch((e) => log(`duel reply: ${e.message}`));
        }
      }
      if (ev.type === 'won') {
        d.games += 1; d.burned = String(BigInt(d.burned) + ev.burned);
        const w = d.players[ev.winner] || (d.players[ev.winner] = { wins: 0, losses: 0, won: '0' });
        const l = d.players[ev.loser] || (d.players[ev.loser] = { wins: 0, losses: 0, won: '0' });
        w.wins += 1; w.won = String(BigInt(w.won) + ev.payout); l.losses += 1;
        delete d.stakes[ev.id];
      }
      if (ev.type === 'drawn') { d.games += 1; delete d.stakes[ev.id]; }
      const m = message(ev, { site, explorer: o.explorer, stakes, duels: d.duels });
      if (ev.type === 'won' || ev.type === 'drawn') { delete d.duels[ev.id]; d.challenges = d.challenges.filter((c) => c.game !== ev.id); }
      if (!m) continue;
      for (const chat of o.chats) await o.send(chat, m.html, m.buttons).then(() => { sent += 1; }).catch((e) => log(`arena send to ${chat} failed: ${e.message}`));
    }
    d.next = to + 1;
    await o.file.save();
    return sent;
  }

  async function board() {
    const d = await o.file.load();
    const rows = Object.entries(d.players).sort((a, b) => b[1].wins - a[1].wins || (BigInt(b[1].won) > BigInt(a[1].won) ? 1 : -1)).slice(0, 10);
    const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;
    return [
      '⚔️ <b>LOCKRA Arena</b>', '',
      `🎮 ${d.games} game${d.games === 1 ? '' : 's'} played · 🔥 ${fmt(BigInt(d.burned))} $LOCKRA burned`, '',
      rows.length ? rows.map(([a, p], i) => `${medal(i)} <code>${short(a)}</code> · ${p.wins}W ${p.losses}L · ${fmt(BigInt(p.won))} won`).join('\n') : 'No games yet. Be the first champion!',
    ].join('\n');
  }

  async function run({ signal, intervalMs = 5000 } = {}) {
    while (!signal?.aborted) {
      await tick().catch((e) => log(`arena: ${e.message}`));
      await new Promise((res) => { const t = setTimeout(res, intervalMs); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
    }
  }

  /** Numbers for /stats: games played, Arena fee burns and the player with the most wins. */
  async function summary() {
    const d = await o.file.load();
    const top = Object.entries(d.players).sort((a, b) => b[1].wins - a[1].wins || (BigInt(b[1].won) > BigInt(a[1].won) ? 1 : -1))[0];
    return { games: d.games, burned: BigInt(d.burned), champion: top && top[1].wins > 0 ? { address: top[0], wins: top[1].wins } : null };
  }

  /** The group message for a /challenge; call record(messageId) once it is posted. */
  function challenge({ chat, from, to, units, amount }) {
    return {
      html: [`⚔️ <b>${esc(from)} challenges ${esc(to)}!</b>`, '', `Stake: <b>${fmt(units)} $LOCKRA</b> each. Rock, paper, scissors, settled on-chain.`, 'Moves stay sealed until both reveal. Winner takes the pot, 2.5% is burned 🔥', '', `<i>${esc(from)}: open the duel with the button below. I'll post the game link for ${esc(to)} here.</i>`].join('\n'),
      buttons: [[{ text: `⚔️ Open the ${Number(amount).toLocaleString('en-US')} duel`, url: `${site}?stake=${amount}` }]],
      async record(msgId) {
        const d = await o.file.load();
        const now = (o.now || Date.now)();
        d.challenges = (d.challenges || []).filter((c) => now - c.at < CHALLENGE_TTL || c.game).slice(-50);
        d.challenges.push({ chat, msgId, from, to, stake: String(units), at: now, game: null });
        await o.file.save();
      },
    };
  }

  return { tick, board, run, site, summary, challenge };
}

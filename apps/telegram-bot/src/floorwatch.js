// Floor alerts: the bot watches the $LOCKRA floor and tells the group each time it climbs another
// step (5% by default). The floor is tracked in ETH, the unit it is built in, so ETH's own price
// moves never trigger an alert. The last announced floor is kept in a small JSON file, so a restart
// never repeats an alert.

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { usd } from './floor.js';

export function floorWatchFile(path) {
  return {
    async load() { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return {}; } },
    async save(d) { await mkdir(dirname(path), { recursive: true }); await writeFile(`${path}.tmp`, JSON.stringify(d)); await rename(`${path}.tmp`, path); },
  };
}

/** The alert text for a floor that went from `from` to `f.priceQuote` (both in the quote token). */
export function alertText(f, from, symbol = '$LOCKRA') {
  const up = (f.priceQuote / from - 1) * 100;
  return [
    `🛡️📈 <b>The ${symbol} floor just went up ${up.toFixed(up < 10 ? 1 : 0)}%</b>`, '',
    `New floor price: <b>${f.priceUsd != null ? usd(f.priceUsd) : `${f.priceQuote.toPrecision(4)} ${f.quote}`}</b>`,
    f.mcapUsd != null ? `Floor market cap: <b>${usd(f.mcapUsd)}</b>` : null,
    f.backing != null ? `Backing the floor: <b>${f.backing.toFixed(f.backing < 10 ? 3 : 2)} ${f.quote}</b>` : null,
    '',
    'Every trade raises it. It never comes back down. 🔒',
  ].filter((l) => l != null).join('\n');
}

/**
 * One check: post when the floor is `pct`% above the last announced one (and the cooldown is over).
 * @returns {Promise<boolean>} true when an alert went out
 */
export async function checkFloor({ floor, file, chats, send, pct = 5, cooldownMs = 30 * 60_000, now = Date.now, log = () => {} }) {
  const f = await floor.load();
  if (!f || !(f.priceQuote > 0)) return false;
  const d = await file.load();
  if (!(d.base > 0) || d.quote !== f.quote || f.priceQuote < d.base) { // first run, new pair, or a reset
    await file.save({ base: f.priceQuote, quote: f.quote, at: d.at || 0 });
    return false;
  }
  if (f.priceQuote < d.base * (1 + pct / 100) || now() - (d.at || 0) < cooldownMs) return false;
  const html = alertText(f, d.base);
  for (const chat of chats) await send(chat, html).catch((e) => log(`floor alert to ${chat}: ${e.message}`));
  await file.save({ base: f.priceQuote, quote: f.quote, at: now() });
  return true;
}

export async function runFloorAlerts({ signal, intervalMs = 60_000, ...o }) {
  while (!signal?.aborted) {
    await checkFloor(o).catch((e) => o.log?.(`floor alerts: ${e.message}`));
    await new Promise((res) => { const t = setTimeout(res, intervalMs); signal?.addEventListener('abort', () => { clearTimeout(t); res(); }, { once: true }); });
  }
}

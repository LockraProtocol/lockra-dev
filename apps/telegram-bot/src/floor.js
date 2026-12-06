// /floor: the live $LOCKRA floor, read straight from FoboHook on Robinhood Chain.
//
// Every FOBO token trades in one Uniswap v4 pool owned by FoboHook. Part of every swap's tax feeds a
// floor: a wall under the price, sized to buy back every token held outside the pool, raised at most
// once per block, never lowered (github.com/fobodotfun/contracts). FoboHook.floorOf(key) returns the
// floor tick, the worst-case price at the band's far edge and the circulating supply, so the floor
// price and the floor market cap need nothing but one eth_call.
//
// When FOBO_API_KEY is set, the bot asks fobo's own floor API first (the numbers fobo.fun shows) and
// reads the chain only if the API is down. The key stays in the server's environment.

export const FOBO_HOOK = '0x0af57f62982d03066ef917acad87f771c06528ec';
const FLOOR_OF = '0xfb16a3a9'; // floorOf((address,address,uint24,int24,address))
const SPACING = 60;
/** Quotes a FOBO pool can be paired with, tried in order: ETH first, then USDG. */
export const QUOTES = [
  { address: '0x0000000000000000000000000000000000000000', symbol: 'ETH', decimals: 18 },
  { address: '0x5fc5360d0400a0fd4f2af552add042d716f1d168', symbol: 'USDG', decimals: 6, usd: 1 },
];

const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addr = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');

/** Calldata for floorOf(keyFor(quote, token)): currency0 = quote, currency1 = token, no LP fee, spacing 60. */
export function floorCall(token, quote, hook = FOBO_HOOK) {
  return FLOOR_OF + addr(quote) + addr(token) + word(0) + word(SPACING) + addr(hook);
}

/** Decode floorOf's (int24 tickF, uint160 sqrtPriceX96, uint256 circulating). */
export function decodeFloor(hex) {
  const h = String(hex || '').replace(/^0x/, '');
  if (h.length < 192) return null;
  const w = (i) => BigInt('0x' + h.slice(i * 64, (i + 1) * 64));
  return { tickF: Number(BigInt.asIntN(24, w(0))), sqrtPriceX96: w(1), circulating: w(2) };
}

/**
 * Floor price in quote per token. The pool's sqrtPriceX96 is sqrt(token per quote) in raw units, so the
 * quote price of one token is 2^192 / sqrt^2, scaled by the two tokens' decimals.
 */
export function floorPrice(sqrtPriceX96, tokenDecimals = 18, quoteDecimals = 18) {
  const s = Number(sqrtPriceX96);
  if (!s) return 0;
  return (2 ** 192 / (s * s)) * 10 ** (tokenDecimals - quoteDecimals);
}

/** $0.00001234 / $1.23 / $40.7K / $1.25M */
export function usd(v) {
  if (v == null || !Number.isFinite(v)) return '–';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v === 0) return '$0';
  const zeros = Math.max(0, -Math.floor(Math.log10(v)) - 1);
  return `$${v.toFixed(Math.min(zeros + 4, 18))}`;
}

/**
 * @param {{ rpc: Function, token: string, ethUsd?: Function, price?: Function, decimals?: number,
 *   hook?: string, symbol?: string, cacheMs?: number, now?: Function }} o
 *   rpc(method, params); ethUsd() → ETH in USD; price() → the token's market price in USD (optional).
 */
export function createFloor(o) {
  const now = o.now || Date.now;
  const decimals = o.decimals ?? 18;
  const symbol = o.symbol || '$LOCKRA';
  let quote = null; let cache = null; let at = 0;

  async function read(q) {
    const res = await o.rpc('eth_call', [{ to: o.hook || FOBO_HOOK, data: floorCall(o.token, q.address, o.hook) }, 'latest']);
    const f = decodeFloor(res);
    return f && f.circulating > 0n && f.sqrtPriceX96 > 0n ? f : null;
  }

  /** fobo's floor API: { quote, priceQuote, priceUsd, mcapUsd, backing, marketUsd, abovePct } or null. */
  async function fromApi() {
    if (!o.apiKey) return null;
    const doFetch = o.fetch || globalThis.fetch;
    const url = `${o.apiUrl || 'https://fobo.fun/api/v1'}/tokens/${o.token}/floor`;
    const r = await doFetch(url, { headers: { authorization: `Bearer ${o.apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`fobo api ${r.status}`);
    const j = await r.json();
    const n = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    const priceUsd = n(j?.floorPrice?.usd);
    if (priceUsd == null) throw new Error('fobo api: no floor price');
    return { quote: j?.pair?.symbol || 'ETH', priceQuote: n(j?.floorPrice?.quote), priceUsd, mcapUsd: n(j.floorMcapUsd), backing: n(j.floorQuote), marketUsd: n(j.priceUsd), abovePct: n(j.aboveFloorPct), source: 'fobo' };
  }

  /** { quote, priceQuote, priceUsd, mcapUsd, ... } or null when the floor cannot be read. */
  async function load() {
    if (cache && now() - at < (o.cacheMs ?? 15_000)) return cache;
    const api = await fromApi().catch((e) => { o.log?.(`floor api: ${e.message}`); return null; });
    if (api) { cache = api; at = now(); return cache; }
    let f = null;
    if (quote) f = await read(quote);
    else for (const q of QUOTES) { f = await read(q).catch(() => null); if (f) { quote = q; break; } }
    if (!f) return null;
    const priceQuote = floorPrice(f.sqrtPriceX96, decimals, quote.decimals);
    const quoteUsd = quote.usd ?? (o.ethUsd ? await o.ethUsd().catch(() => null) : null);
    const priceUsd = quoteUsd ? priceQuote * quoteUsd : null;
    // Floor market cap = floor price × total supply, as fobo.fun shows it.
    const ts = await o.rpc('eth_call', [{ to: o.token, data: '0x18160ddd' }, 'latest']).catch(() => null);
    const circ = Number(ts && String(ts).length > 2 ? BigInt(ts) : f.circulating) / 10 ** decimals;
    cache = { quote: quote.symbol, priceQuote, priceUsd, mcapUsd: priceUsd != null ? priceUsd * circ : null, circulating: circ, tickF: f.tickF };
    at = now();
    return cache;
  }

  /** The /floor reply (HTML), or null when the floor cannot be read. */
  async function text() {
    const f = await load();
    if (!f) return null;
    const market = f.marketUsd ?? (o.price ? await o.price().catch(() => null) : null);
    const above = f.abovePct ?? (market && f.priceUsd ? (market / f.priceUsd - 1) * 100 : null);
    return [
      `🛡️ <b>${symbol} Floor</b> · live`, '',
      `Floor price: <b>${f.priceUsd != null ? usd(f.priceUsd) : `${f.priceQuote.toPrecision(4)} ${f.quote}`}</b>`,
      f.mcapUsd != null ? `Floor market cap: <b>${usd(f.mcapUsd)}</b>` : null,
      f.backing != null ? `Backing the floor: <b>${f.backing.toFixed(f.backing < 10 ? 3 : 2)} ${f.quote}</b>` : null,
      market ? `Current price: <b>${usd(market)}</b>${above != null && above >= 0 ? ` (+${above.toFixed(above < 10 ? 1 : 0)}% above the floor)` : ''}` : null,
      '',
      'On fobo, the floor only moves up. Every trade raises it. 📈',
    ].filter((l) => l != null).join('\n');
  }

  return { load, text };
}

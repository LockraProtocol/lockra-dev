import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNewYear, memoryNewYearFile, batches, countdown } from '../src/newyear.js';
import { createBot } from '../src/bot.js';
import { parseCommand } from '../src/parse.js';

const AT = Date.parse('2027-01-01T00:00:00Z');
function setup(t0) {
  let t = t0; const calls = []; const file = memoryNewYearFile();
  const ny = createNewYear({
    call: async (m, p) => { calls.push({ m, p }); return { message_id: 9 }; }, file, chats: ['-100'], username: 'Lockra_bot', at: AT, now: () => t, pause: 0,
    sealFn: async (msg) => ({ link: 'https://lockra.buzz/#c=' + Buffer.from(msg).toString('hex') }),
    openFn: async (link) => (t >= AT ? { status: 'opened', message: Buffer.from(link.split('c=')[1], 'hex').toString() } : { status: 'locked' }),
  });
  return { ny, calls, file, set: (x) => { t = x; } };
}
const dm = (id, name) => ({ chat: { id, type: 'private' }, from: { id, username: name } });

test('/2027 parses as a command', () => {
  assert.deepEqual(parseCommand('/2027 hello'), { name: '2027', args: 'hello' });
});

test('seals, limits per user and posts milestones', async () => {
  const { ny, calls, file } = setup(AT - 10 * 86400_000);
  for (let i = 0; i < 3; i++) assert.match((await ny.sealFor(dm(1, 'a'), `call ${i}`)).text, /Sealed for 2027/);
  assert.match((await ny.sealFor(dm(1, 'a'), 'one more')).text, /already sealed 3/);
  assert.match((await ny.sealFor(dm(2, 'b'), 'x'.repeat(281))).text, /280/);
  for (let i = 0; i < 7; i++) await ny.sealFor(dm(10 + i, 'u' + i), 'hi');
  assert.equal((await file.load()).capsules.length, 10);
  assert.ok(calls.some((c) => /10 capsules sealed for 2027/.test(c.p.text)));
  assert.match((await ny.status()).text, /Capsules sealed here: <b>10<\/b>/);
});

test('opens everything at midnight: intro, batched reveals, DMs, outro', async () => {
  const { ny, calls, file, set } = setup(AT - 86400_000);
  await ny.sealFor(dm(1, 'alice'), 'BTC 200k <3');
  await ny.sealFor(dm(2, 'bob'), 'marathon');
  assert.equal(await ny.tick(), 0);
  set(AT + 5000);
  assert.equal(await ny.tick(), 2);
  const texts = calls.map((c) => c.p.text);
  assert.ok(texts.some((t) => /HAPPY 2027/.test(t)));
  assert.ok(texts.some((t) => /@alice[\s\S]*BTC 200k &lt;3[\s\S]*@bob/.test(t)));
  assert.equal(calls.filter((c) => c.p.chat_id === 1 || c.p.chat_id === 2).length, 2);
  assert.ok(texts.some((t) => /That's all 2 capsules/.test(t)));
  assert.equal((await file.load()).capsules.length, 0);
  assert.equal(await ny.tick(), 0, 'nothing twice');
});

test('batches stay under the limit', () => {
  const b = batches(Array.from({ length: 50 }, () => 'x'.repeat(300)), 1000);
  assert.ok(b.every((s) => s.length <= 1000));
  assert.equal(b.join('\n\n').length, 50 * 300 + 49 * 2);
  assert.equal(countdown(90061000), '1d 1h 1m');
});

test('bot: group /2027 hides the message and shows the countdown; DM seals', async () => {
  const { ny } = setup(AT - 86400_000);
  const calls = [];
  const bot = createBot({ call: async (m, p) => { calls.push({ m, p }); return {}; }, username: 'Lockra_bot', newyear: ny });
  await bot.handleUpdate({ update_id: 1, message: { message_id: 5, text: '/2027 my secret', chat: { id: -1, type: 'supergroup' }, from: { id: 3 } } });
  assert.equal(calls[0].m, 'deleteMessage');
  assert.match(calls[1].p.text, /private chat[\s\S]*The 2027 Capsule/);
  await bot.handleUpdate({ update_id: 2, message: { message_id: 6, text: '/2027 BTC 200k', chat: { id: 7, type: 'private' }, from: { id: 7, username: 'z' } } });
  assert.match(calls.at(-1).p.text, /Sealed for 2027/);
  await bot.handleUpdate({ update_id: 3, message: { message_id: 7, text: '/start y2027', chat: { id: 7, type: 'private' }, from: { id: 7 } } });
  assert.match(calls.at(-1).p.text, /Seal your 2027 capsule/);
});

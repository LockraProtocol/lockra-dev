# LOCKRA Telegram bot

Seal and open LOCKRA time capsules without leaving Telegram. Built on [lockra-sdk](../../packages/sdk).

| Command | Where | What it does |
| --- | --- | --- |
| `/seal 30d your message` | Private chat | Seals the message and replies with a lockra.buzz link. |
| `/seal 2027-01-01 your message` | Private chat | Same, with a UTC date (`2027-01-01T18:30` also works). |
| `/open <link>` | Anywhere | Shows how long is left, or the message once unlocked. |
| `/open` as a reply | Anywhere | Opens the capsule link in the replied-to message. |
| `/predict` | Private chat | Seal a prediction. It is announced sealed in the group and revealed there automatically when its time comes. |
| `/leaderboard` | Anywhere | Best prediction callers, judged by the group (`/top` also works). |
| `/raffle` | Anywhere | Raffle tickets, wallets, burned amount and countdown, live from the explorer. |
| `/lockra` | Anywhere | $LOCKRA price, market cap, liquidity, volume, burns, Arena and quick links. |
| `/challenge @user 5000` | Group | Calls someone out to an Arena duel. The bot replies with the game link once the challenger opens a game with that stake, and names both players in the result. |
| `/floor` | Anywhere | The live $LOCKRA floor from fobo's floor API (set `FOBO_API_KEY`), or read from FoboHook: floor price, floor market cap and how far the price sits above it. |
| `/help` | Anywhere | How LOCKRA works. |
| `/chatid` | Anywhere | Shows the chat id, for setting up alerts. Not listed in the menu. |

Times: `30m`, `2h`, `7d`, `2w`, `3mo`, `1y` or a UTC date. Minimum 1 minute, maximum 100 years. Messages up to 1,000 characters.

## Privacy by design

- **Sealing only happens in private chats.** In a group, `/seal` would expose the secret to everyone, so the bot deletes the command (when it has permission) and points the user to a private chat.
- **Nothing is stored.** No database, no logs of messages. Buy alerts only read public blockchain data. Rate limits (10 seals per user per hour) live in memory only.
- The author name in the capsule is the user's public `@username`, and it is tamper-proof.
- The bot never asks for wallets, seed phrases or private keys.

## Run it

Requires Node.js 20+ and a bot token from [@BotFather](https://t.me/BotFather).

```sh
cd apps/telegram-bot
npm install
TELEGRAM_BOT_TOKEN=123456:ABC... npm start
```

The bot uses long polling, so it needs no public URL, domain or open port. Run exactly one instance per token.

### Deploy on Railway

1. railway.com → **New Project** → **Deploy from GitHub repo** → `LockraProtocol/lockra-dev`.
2. Service **Settings** → **Root Directory**: `apps/telegram-bot`.
3. **Variables** → add `TELEGRAM_BOT_TOKEN` with the token from @BotFather.
4. Deploy. The logs show `@YourBot is running`.

Any platform that can run `npm start` with an environment variable works the same way (Render background worker, Fly.io, a VPS with pm2 or systemd).

### Add it to your group

1. Add the bot to the group.
2. Make it an admin with only **Delete messages** enabled, so it can remove `/seal` commands posted in the group.

## Sealed predictions

`/predict 7d $LOCKRA hits 300K market cap` in a private chat seals the prediction with the same timelock encryption as any capsule. The bot posts a sealed announcement in the group (`PREDICT_CHAT_IDS`, or the alert chats by default) and, when the time comes, replies to that announcement with the revealed text. Nobody can read or change a prediction early, not even its author.

When a prediction is revealed, the group votes on it for 24 hours with two buttons: ✅ Called it / ❌ Missed it. One vote per person (it can be changed), and authors cannot vote on their own. When voting closes, the bot posts the verdict and the majority result counts on `/leaderboard` (ties and predictions with no votes are not scored). Votes are kept in `scores.json` next to the predictions file (or `SCORES_FILE`), so on Railway they live on the same volume.

Pending predictions are kept in a small JSON file (`PREDICTIONS_FILE`, default `data/predictions.json`). On Railway, add a volume and point `PREDICTIONS_FILE` into it so pending reveals survive redeploys. If the file is lost, nothing breaks: anyone can reply `/open` to an announcement to open it.

## Buy and burn alerts

The bot can post every $LOCKRA buy and burn to your groups, read straight from Robinhood Chain over RPC. No third-party buy bot, no ads, no API keys.

A buy is recognised by its shape, so it works with any DEX: in one transaction a pool contract sends $LOCKRA to a wallet and receives another token (usually WETH) in return. Router hops are followed to the final buyer, sells are ignored. To trust only specific pools, set `POOL_ADDRESSES`.

Each alert shows what was paid (with the USD value from the explorer's ETH price), how much $LOCKRA was bought, the buyer, a link to the transaction and the market cap. Burns show the amount and the raffle tickets it earns.

Turn it on:

1. Add the bot to the group and send `/chatid`. It replies with the id (for groups it starts with `-100`).
2. Set `ALERT_CHAT_IDS` to that id (several ids separated by commas) and redeploy.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Yes | Token from @BotFather. Keep it secret. |
| `TELEGRAM_API_URL` | No | Alternative Bot API server, used in tests. |
| `ALERT_CHAT_IDS` | No | Chats that receive buy and burn alerts, comma separated. Alerts are off when empty. |
| `ALERT_MIN_USD` | No | Skip buys smaller than this many dollars. Default `0`. |
| `ALERT_STEP_USD` | No | One emoji per this many dollars, up to 30. Default `10`. |
| `ALERT_EMOJI` | No | Emoji used for the buy strength line. Default `🟢`. |
| `ALERT_EMOJI_ID` | No | A custom (animated) Telegram emoji for the strength line. Send the emoji to the bot in a private chat to get its id. Telegram may require the bot to own a Fragment username to show custom emoji; otherwise `ALERT_EMOJI` is shown. |
| `ALERT_MEDIA` | No | GIF or video sent with each alert. Send it to the bot in a private chat and it replies with the exact value to use (`video:…` or `animation:…`). A direct URL also works. |
| `BURN_MEDIA` | No | GIF or video for burn alerts, same format as `ALERT_MEDIA`. Defaults to `ALERT_MEDIA`. |
| `ARENA_BURN_MEDIA` | No | GIF or video for Arena fee burns, same format as `ALERT_MEDIA`. Defaults to `BURN_MEDIA`. |
| `BURNERS_CHAT_IDS` | No | Chats for the Sunday "top burners of the week" post. Defaults to `ALERT_CHAT_IDS`. Set `BURNERS_WEEKLY=0` to turn the post off. |
| `BURNERS_HOUR` | No | Hour (CET) of the Sunday post. Default `20`. |
| `BURNERS_FILE` | No | Remembers the last week posted. Defaults to `burners.json` next to the predictions file. |
| `NEWYEAR_CHAT_IDS` | No | Chats where the 2027 Capsule count and the midnight reveals are posted. Defaults to `ALERT_CHAT_IDS`. `NEWYEAR=0` turns it off. |
| `NEWYEAR_FILE` | No | Where 2027 capsules are kept until midnight. Defaults to `newyear.json` next to the predictions file. Use a Railway volume so they survive redeploys. |
| `ALERT_BURNS` | No | Set to `false` to skip burn alerts. |
| `BUY_URL`, `CHART_URL` | No | Buy button link (default: the token on fobo.fun) and an optional Chart button. Each alert also has a Tx button. |
| `RAFFLE_URL`, `RAFFLE_TICKET` | No | Raffle link and tokens per ticket. Defaults: lockra.buzz/raffle, `50000`. |
| `RAFFLE_START`, `RAFFLE_END` | No | Campaign window (ISO dates, UTC) for `/raffle`. Defaults to the FOBO × LOCKRA raffle. |
| `RAFFLE_PRIZE`, `RAFFLE_MAX_TICKETS` | No | Prize text and tickets per wallet for `/raffle`. |
| `POOL_ADDRESSES` | No | Only count buys from these pool addresses, comma separated. |
| `PREDICT_CHAT_IDS` | No | Chats where predictions are announced and revealed. Defaults to `ALERT_CHAT_IDS`. |
| `PREDICTIONS_FILE` | No | Where pending predictions are stored. Default `data/predictions.json`. |
| `TOKEN_ADDRESS`, `RPC_URL`, `EXPLORER_URL` | No | Default to $LOCKRA on Robinhood Chain. |

## Tests

```sh
npm test
```

The suite covers command parsing, sealing and opening against a local test beacon, group privacy, rate limits, error handling and the long-polling loop.


## LOCKRA KOLs

Sealed calls with a public track record (lockra.buzz/kols).

- KOLs apply in a private chat: `/kol join @x 0xWallet`. Admins in `KOL_ADMIN_IDS` (comma-separated Telegram user ids) get Approve / Reject buttons.
- Verified KOLs seal calls in private: `/call 0xToken 5M 7d` (token, market cap target, 1h to 90d). The call is announced sealed in the KOL's linked channel and in `PREDICT_CHAT_IDS`, and revealed at the deadline: a hit if the DexScreener market cap is at or above the target. Harder targets earn more points.
- `/kol channel` gives a one-time code; posting `/link CODE` in a channel where the bot is admin links it.
- `/kols` shows the season ranking. Seasons are calendar months (UTC); the winner is crowned KOL of the month.
- Badges: verified, holder tiers (250K / 1M / 5M $LOCKRA in the KOL wallet), sniper, on fire, diamond hands, KOL of the month.
- Data lives in `kols.json` next to the predictions file (or `KOLS_FILE`). If `PORT` is set, the bot serves it read-only at `/kols.json` for the website.

### Floor alerts

The bot posts to the alert chats each time the $LOCKRA floor climbs another `FLOOR_ALERT_PCT` percent (default 5, `0` turns it off), with a 30 minute cooldown. The floor is tracked in ETH, so ETH's own price moves never trigger it. State lives in `floor.json` next to the other data files.

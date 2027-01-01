# Bindered data

Private data for the Bindered app.

- `data.json` is written by the app: people, orders, payments, alerts.
- `history/` is the price archive, appended to every night, plus `images.json`, the pictures the robot has found.
- `img/` holds photos your group took in the app.
- `robot/update.mjs`, run by `.github/workflows/prices.yml`, fetches the newest price robot from https://github.com/edus1898/sleeved-starter every night. `robot/robot.mjs` is the one used when that does not work.
- `robot/config.json` lists the games to fetch, by Cardmarket game number. `null` means the game is on, with the number the robot knows. `false` switches it off.
- The `market` branch holds the files the app reads. It is rebuilt every night.

## Runs

The robot starts once a night, and when somebody opens the app and the prices are older than eight hours. The first run of a day reads everything. Later ones read prices, wanted cards and order pictures, and whatever did not work earlier that day. Started by hand on the Actions page, `full` reads everything again. Each run shows a table of what it brought and what went wrong.

## Secrets (Settings, Secrets and variables, Actions)

All of them are optional. Nothing stops working without them.

- `CARDTRADER_TOKEN`: prices per language, and notifications on phones.
- `DISCORD_WEBHOOK`, or `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`: messages to a chat.
- `VAPID_PRIVATE_KEY`: a signing key only for notifications (32 bytes, base64url). Without it the key comes from `CARDTRADER_TOKEN`, as before. When you add or change it, phones sign up again by themselves the next time the app is opened on them.
- `VAPID_SUBJECT`: where the push services can reach you, as `mailto:` or `https:` address. Without it the address of the app is used.
- `ROBOT_SHA256`: only for collections that fetch the newest robot by themselves. When set, only a robot with exactly this fingerprint runs, otherwise the collection's own copy does. You then have to change it with every update.

Keep this repository private.

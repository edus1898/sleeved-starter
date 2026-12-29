# Bindered data

Private data for the Bindered app.

- `data.json` is written by the app: people, orders, payments, alerts.
- `history/` is the price archive, appended to every night, plus `images.json`, the pictures the robot has found.
- `img/` holds photos your group took in the app.
- `robot/update.mjs`, run by `.github/workflows/prices.yml`, fetches the newest price robot from https://github.com/edus1898/sleeved-starter every night. `robot/robot.mjs` is the one used when that does not work.
- `robot/config.json` lists the games to fetch, by Cardmarket game number.
- The `market` branch holds the files the app reads. It is rebuilt every night.

Keep this repository private.

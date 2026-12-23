# Sleeved data

Private data for the Sleeved app.

- `data.json` is written by the app: people, orders, payments, alerts.
- `history/` is the price archive, appended to every night, plus `images.json`, the pictures the robot has found.
- `img/` holds photos your group took in the app.
- `robot/update.mjs` is the price robot, run by `.github/workflows/prices.yml`.
- `robot/config.json` lists the games to fetch, by Cardmarket game number.
- The `market` branch holds the files the app reads. It is rebuilt every night.

Keep this repository private.

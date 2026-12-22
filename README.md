# Trading Portal

A crypto trading portal built on the vendored [Vela](https://github.com/luxalgo/vela) charting
library (same `vendor/` tree as VelaChart), with live market data for every tradable pair on
Delta Exchange India.

Live: https://claudejatin1.github.io/trading-portal/ (deploys on push to `main`).

## What it does

- **Markets** (dropdown from the pair name in the header): every live Delta Exchange India perpetual and spot pair, with live price, 24h
  change and volume. Search, sort, favourites (★) and Perps/Spot filters.
- **Chart**: Vela workspace with drawing tools, indicators and the custom Pine Script editor
  (Pine v1 to v6; a script without a `//@version` line runs as v1, as on TradingView).
  Candles load from Delta's REST history and update live from the `candlestick_<res>` socket.
- **Recent trades**: Delta's `all_trades` WebSocket channel. Click a trade to use its price in the
  order ticket.
- **Paper trading**: market, limit and stop orders with leverage, TP/SL, isolated margin, fees
  and liquidation, filled against live Delta prices. Positions, orders and TP/SL show on the
  chart as draggable lines. Account state is kept in the browser (localStorage).
  No real orders are sent: placing real Delta orders would need a signed API key.

## Data

- REST calls go straight to `https://api.india.delta.exchange` (it allows cross-origin browser
  requests). If a direct call fails, they retry through the ChartBE proxy
  (`https://chartbe.onrender.com/delta/...`; override with `?api=<url>` or `VITE_API_BASE_URL`).
- Live updates come straight from `wss://socket.india.delta.exchange` (WebSockets are not
  subject to CORS). If the socket can't connect, tickers, candles, book and trades fall back
  to REST polling.

## Develop

```sh
npm ci
npm run dev    # http://localhost:5173 (an origin ChartBE allows)
npm run build
```

See `vendor/README.md` for the vendored packages, their licences (Vela is Apache-2.0;
vela-pinets and PineTS are AGPL-3.0) and local changes.

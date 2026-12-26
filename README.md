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
- **Options** (button in the header): BTC, ETH and XAUT option chains. *Current* shows live mark
  price, IV, delta and volume by expiry. *Expired* shows every contract that expired on a chosen
  day, back to 28 December 2023, with what each one paid. Click a price to chart that contract
  from traded or mark prices; the Backtest link then opens on the same contract. Data only:
  paper trading is not available for options.
- **Recent trades**: Delta's `all_trades` WebSocket channel. Click a trade to use its price in the
  order ticket.
- **Paper trading**: market, limit and stop orders with leverage, TP/SL, isolated margin, fees
  and liquidation, filled against live Delta prices. Positions, orders and TP/SL show on the
  chart as draggable lines. Account state is kept in the browser (localStorage).
  No real orders are sent: placing real Delta orders would need a signed API key.

## Strategies (`/strategies/`)

100 rule-based strategies, each with a backtest that opens with one press.

- **Dashboard**: how each strategy did on the chosen market after charges, with search, filters and
  sorting. "Test all 100" downloads the candles once and keeps them in the browser.
- **Anti strategy**: a switch on the dashboard and on every strategy trades each signal the other way
  round. By default it is the exact opposite trade: same moment and size, with the original's stop-loss
  as the target and its target as the stop-loss. The stop and target can also keep the original's
  distances. "Test all 100" runs both ways.
- **Backtest page**: every setting (timeframe, session, ATR period, stop, target, trailing stop,
  position size, filters, charges), price chart with trades, equity, drawdown, monthly returns, trade
  list, CSV export, comparison and saved versions. The original strategy is never overwritten.
- **Optimize and Walk-forward**: settings are chosen on training and validation data and judged on
  data the search never saw.
- **Pine Script v6**: copy or download any configuration as a TradingView strategy.
- **Data**: Delta candles, or a CSV file for NSE, MCX and anything else. NSE and MCX have no free live
  feed; the page can also read candles from a server of your own that talks to a broker's API.

How it is built (`src/strategies/`):

| Folder | What it holds |
|---|---|
| `defs/` | The 100 strategies: rules, settings, stop and target. One rule text drives the backtest, the explanation and the Pine export, so they can't drift apart |
| `core/` | Engine: indicators, rule language, order simulation, charges, metrics, market conditions, optimizer |
| `data/` | Delta download and browser storage (IndexedDB) |
| `ui/` | The pages |
| `worker.ts` | Runs the engine off the main thread |

Rules the engine keeps: signals use closed candles only and fill at the next open; a larger timeframe
is read from its last closed candle; when a stop and a target fall inside one candle the stop counts
first; missing candles are never filled in. Exchange hours and charges are in `core/markets.ts` with
the date they were checked. To add a strategy, append it to a file in `defs/` (IDs follow the order, so
add at the end of `price.ts`).

These are tests on past prices, not advice. No strategy is guaranteed to make money.

## Data

- REST calls go straight to `https://api.india.delta.exchange` (it allows cross-origin browser
  requests). If a direct call fails, they retry through the ChartBE proxy
  (`https://chartbe.onrender.com/delta/...`; override with `?api=<url>` or `VITE_API_BASE_URL`).
- Live updates come straight from `wss://socket.india.delta.exchange` (WebSockets are not
  subject to CORS). If the socket can't connect, tickers, candles, book and trades fall back
  to REST polling.
- Options: chains come from `/v2/tickers` (current) and `/v2/products?states=expired&expiry=YYYY-MM-DD`
  (expired). A contract is written as on Delta, `C-BTC-51800-251226` (call or put, underlying, strike,
  expiry as DDMMYY). `-MARK` on the end is this portal's own way to ask for mark-price candles.

## Develop

```sh
npm ci
npm run dev    # http://localhost:5173 (an origin ChartBE allows)
npm run build
```

See `vendor/README.md` for the vendored packages, their licences (Vela is Apache-2.0;
vela-pinets and PineTS are AGPL-3.0) and local changes.

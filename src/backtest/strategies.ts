/**
 * Ready-made Pine strategies for the /backtest page, all built for 15-minute candles.
 *
 * `tested` is what each one returned in this page's engine on Delta Exchange India 15m
 * candles when it was added: 35,000 bars (2025-12-21 → 2026-12-21), 95% of equity per
 * trade, 0.05% commission per side. That year BTC fell about 49%, so much of the profit is
 * from short trades. The "Compare all" tab re-runs them on whatever is loaded now.
 *
 * `rr` / `rrTested` are for fixed risk:reward mode (stop 8×ATR(14), 1% risk per trade, the
 * script's own exits off), tested 2026-12-25 on the same year of BTC, ETH, SOL and XRP 15m
 * candles. `rr` is the ratio from RR_SWEEP with the best combined return over the four.
 * Choosing it on the same candles flatters it: picking the ratio on the first six months and
 * then trading the next six kept a profit for strategies 2, 3, 6 and 10 only.
 */
export interface Strategy {
    name: string;
    /** One line on how it trades. */
    idea: string;
    /** Net return on the past year of 15m candles, per symbol, when it was added. */
    tested: string;
    /** Reward ratio (1:rr) used in fixed risk:reward mode: the best of RR_SWEEP when tested. */
    rr: number;
    /** What fixed risk:reward at that ratio returned, when tested. */
    rrTested: string;
    source: string;
}

const HEADER = (title: string) =>
    `strategy("${title}", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=95, commission_type=strategy.commission.percent, commission_value=0.05)`;

export const STRATEGIES: Strategy[] = [
    {
        name: 'Supertrend 5×30 flip',
        idea: 'Always in the market: long when Supertrend (ATR 30, factor 5) turns up, short when it turns down.',
        tested: 'BTCUSD: profit factor 1.09, 382 trades, max drawdown 24.4%. Net return, 1 year: BTC +22.9%, ETH +23.9%, SOL +22.6%, XRP +17.8%.',
    rr: 5,
        rrTested: 'BTCUSD: 24 trades, win rate 17%, max drawdown 9.7%. Net return, 1 year: BTC −1.4%, ETH −10.3%, SOL −1.1%, XRP +8.7%.',
        source: `//@version=5
${HEADER('Supertrend 5x30 flip')}
atrLen = input.int(30, "ATR length")
factor = input.float(5.0, "Factor")
[st, dir] = ta.supertrend(factor, atrLen)
plot(dir < 0 ? st : na, "Up trend", color.green, style=plot.style_linebr)
plot(dir > 0 ? st : na, "Down trend", color.red, style=plot.style_linebr)

if ta.change(dir) < 0
    strategy.entry("Long", strategy.long)
if ta.change(dir) > 0
    strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'Supertrend 5×50 + EMA 800 filter',
        idea: 'Supertrend (ATR 50, factor 5) flips, but only enters in the direction of the 800-bar EMA (about 8 days); a flip the other way just exits.',
        tested: 'BTCUSD: profit factor 1.35, 200 trades, max drawdown 17.3%. Net return, 1 year: BTC +53.0%, ETH +53.0%, SOL +29.9%, XRP +43.2%.',
    rr: 3,
        rrTested: 'BTCUSD: 40 trades, win rate 35%, max drawdown 6.5%. Net return, 1 year: BTC +14.5%, ETH +23.8%, SOL +20.9%, XRP +15.5%.',
        source: `//@version=5
${HEADER('Supertrend 5x50 + EMA 800')}
atrLen = input.int(50, "ATR length")
factor = input.float(5.0, "Factor")
trendLen = input.int(800, "Trend EMA")
[st, dir] = ta.supertrend(factor, atrLen)
trend = ta.ema(close, trendLen)
plot(dir < 0 ? st : na, "Up trend", color.green, style=plot.style_linebr)
plot(dir > 0 ? st : na, "Down trend", color.red, style=plot.style_linebr)
plot(trend, "Trend EMA", color.gray)

turnUp = ta.change(dir) < 0
turnDown = ta.change(dir) > 0
if turnUp
    strategy.close("Short")
    if close > trend
        strategy.entry("Long", strategy.long)
if turnDown
    strategy.close("Long")
    if close < trend
        strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'Supertrend 4×50 + EMA 800 filter',
        idea: 'A faster Supertrend (factor 4) with the same 800-bar EMA direction filter.',
        tested: 'BTCUSD: profit factor 1.17, 269 trades, max drawdown 28.7%. Net return, 1 year: BTC +29.1%, ETH +70.5%, SOL +38.3%, XRP +32.8%.',
    rr: 4,
        rrTested: 'BTCUSD: 50 trades, win rate 30%, max drawdown 9.0%. Net return, 1 year: BTC +23.8%, ETH +18.9%, SOL +31.5%, XRP +21.1%.',
        source: `//@version=5
${HEADER('Supertrend 4x50 + EMA 800')}
atrLen = input.int(50, "ATR length")
factor = input.float(4.0, "Factor")
trendLen = input.int(800, "Trend EMA")
[st, dir] = ta.supertrend(factor, atrLen)
trend = ta.ema(close, trendLen)
plot(dir < 0 ? st : na, "Up trend", color.green, style=plot.style_linebr)
plot(dir > 0 ? st : na, "Down trend", color.red, style=plot.style_linebr)
plot(trend, "Trend EMA", color.gray)

turnUp = ta.change(dir) < 0
turnDown = ta.change(dir) > 0
if turnUp
    strategy.close("Short")
    if close > trend
        strategy.entry("Long", strategy.long)
if turnDown
    strategy.close("Long")
    if close < trend
        strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'Supertrend 5×50, weekdays only',
        idea: 'Supertrend (ATR 50, factor 5) flips, but new trades only open Monday to Friday (UTC), when crypto trends are cleaner.',
        tested: 'BTCUSD: profit factor 1.09, 294 trades, max drawdown 27.7%. Net return, 1 year: BTC +17.2%, ETH +19.5%, SOL +63.0%, XRP +75.0%.',
    rr: 5,
        rrTested: 'BTCUSD: 7 trades, win rate 29%, max drawdown 4.0%. Net return, 1 year: BTC +4.6%, ETH +4.8%, SOL −12.1%, XRP +7.4%.',
        source: `//@version=5
${HEADER('Supertrend 5x50 weekdays')}
atrLen = input.int(50, "ATR length")
factor = input.float(5.0, "Factor")
[st, dir] = ta.supertrend(factor, atrLen)
plot(dir < 0 ? st : na, "Up trend", color.green, style=plot.style_linebr)
plot(dir > 0 ? st : na, "Down trend", color.red, style=plot.style_linebr)

weekday = dayofweek(time, "UTC") != dayofweek.saturday and dayofweek(time, "UTC") != dayofweek.sunday
turnUp = ta.change(dir) < 0
turnDown = ta.change(dir) > 0
if turnUp
    strategy.close("Short")
    if weekday
        strategy.entry("Long", strategy.long)
if turnDown
    strategy.close("Long")
    if weekday
        strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'Donchian 96 breakout + ATR trailing stop',
        idea: 'Enters on a break of the last 24 hours\u2019 high or low, then rides it with a 6×ATR trailing stop.',
        tested: 'BTCUSD: profit factor 1.13, 287 trades, max drawdown 24.6%. Net return, 1 year: BTC +24.0%, ETH +0.6%, SOL +79.6%, XRP +40.8%.',
    rr: 4,
        rrTested: 'BTCUSD: 34 trades, win rate 32%, max drawdown 7.1%. Net return, 1 year: BTC +20.6%, ETH +2.5%, SOL +8.6%, XRP +12.3%.',
        source: `//@version=5
${HEADER('Donchian 96 + ATR trail')}
len = input.int(96, "Breakout bars")
atrLen = input.int(96, "ATR length")
mult = input.float(6.0, "Trail ATR multiple")
hi = ta.highest(high, len)[1]
lo = ta.lowest(low, len)[1]
a = ta.atr(atrLen)
plot(hi, "Channel high", color.teal)
plot(lo, "Channel low", color.maroon)

var float trail = na
if strategy.position_size > 0
    trail := na(trail) ? high - mult * a : math.max(trail, high - mult * a)
    strategy.exit("Trail L", "Long", stop=trail)
else if strategy.position_size < 0
    trail := na(trail) ? low + mult * a : math.min(trail, low + mult * a)
    strategy.exit("Trail S", "Short", stop=trail)
else
    trail := na

if close > hi
    trail := na
    strategy.entry("Long", strategy.long)
if close < lo
    trail := na
    strategy.entry("Short", strategy.short)
plot(strategy.position_size != 0 ? trail : na, "Trailing stop", color.orange, style=plot.style_linebr)
`,
    },
    {
        name: 'Slow MACD + EMA 800 filter',
        idea: 'MACD stretched 8× (96, 208, 72) so it reads the 2-hour trend; trades its crosses only in the direction of the 800-bar EMA.',
        tested: 'BTCUSD: profit factor 1.40, 166 trades, max drawdown 19.5%. Net return, 1 year: BTC +52.2%, ETH +17.6%, SOL +41.8%, XRP −8.6%.',
    rr: 2,
        rrTested: 'BTCUSD: 54 trades, win rate 46%, max drawdown 10.3%. Net return, 1 year: BTC +19.8%, ETH +11.9%, SOL +16.2%, XRP +6.9%.',
        source: `//@version=5
${HEADER('Slow MACD + EMA 800')}
fastLen = input.int(96, "Fast")
slowLen = input.int(208, "Slow")
sigLen = input.int(72, "Signal")
trendLen = input.int(800, "Trend EMA")
[m, s, h] = ta.macd(close, fastLen, slowLen, sigLen)
trend = ta.ema(close, trendLen)
plot(trend, "Trend EMA", color.gray)

if ta.crossover(m, s)
    strategy.close("Short")
    if close > trend
        strategy.entry("Long", strategy.long)
if ta.crossunder(m, s)
    strategy.close("Long")
    if close < trend
        strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'Slow MACD cross',
        idea: 'The same 8× MACD (96, 208, 72), always in the market: long on a bullish cross, short on a bearish one.',
        tested: 'BTCUSD: profit factor 1.11, 331 trades, max drawdown 27.0%. Net return, 1 year: BTC +28.6%, ETH −24.3%, SOL −8.2%, XRP +39.9%.',
    rr: 1,
        rrTested: 'BTCUSD: 134 trades, win rate 54%, max drawdown 7.6%. Net return, 1 year: BTC +3.6%, ETH +2.4%, SOL −6.8%, XRP +17.3%.',
        source: `//@version=5
${HEADER('Slow MACD cross')}
fastLen = input.int(96, "Fast")
slowLen = input.int(208, "Slow")
sigLen = input.int(72, "Signal")
[m, s, h] = ta.macd(close, fastLen, slowLen, sigLen)

if ta.crossover(m, s)
    strategy.entry("Long", strategy.long)
if ta.crossunder(m, s)
    strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'EMA 200 / 800 crossover',
        idea: 'A 15-minute "golden cross": long when the 200-bar EMA (about 2 days) crosses above the 800-bar EMA, short on the opposite cross.',
        tested: 'BTCUSD: profit factor 1.56, 64 trades, max drawdown 23.0%. Net return, 1 year: BTC +45.3%, ETH −10.1%, SOL +29.9%, XRP −28.2%.',
    rr: 1.5,
        rrTested: 'BTCUSD: 36 trades, win rate 39%, max drawdown 11.9%. Net return, 1 year: BTC −3.0%, ETH −0.3%, SOL +9.0%, XRP +4.8%.',
        source: `//@version=5
${HEADER('EMA 200/800 cross')}
fastLen = input.int(200, "Fast EMA")
slowLen = input.int(800, "Slow EMA")
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast EMA", color.orange)
plot(slow, "Slow EMA", color.aqua)

if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)
if ta.crossunder(fast, slow)
    strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'EMA 50 / 200 crossover (Pine v4)',
        idea: 'Classic 50/200 EMA cross, long and short. Written in Pine Script v4 to show that v4 scripts run here too.',
        tested: 'BTCUSD: profit factor 1.08, 217 trades, max drawdown 27.5%. Net return, 1 year: BTC +13.6%, ETH −9.0%, SOL −8.3%, XRP −24.0%.',
    rr: 3,
        rrTested: 'BTCUSD: 45 trades, win rate 31%, max drawdown 6.5%. Net return, 1 year: BTC +8.4%, ETH −1.9%, SOL +16.2%, XRP +3.6%.',
        source: `//@version=4
strategy("EMA 50/200 cross v4", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=95, commission_type=strategy.commission.percent, commission_value=0.05)
fastLen = input(50, "Fast EMA")
slowLen = input(200, "Slow EMA")
fast = ema(close, fastLen)
slow = ema(close, slowLen)
plot(fast, color=color.orange)
plot(slow, color=color.aqua)
if crossover(fast, slow)
    strategy.entry("Long", strategy.long)
if crossunder(fast, slow)
    strategy.entry("Short", strategy.short)
`,
    },
    {
        name: 'Slow RSI momentum',
        idea: 'RSI over 224 bars (about 2.3 days): long when it climbs through 55, short when it falls through 45, flat back across 50.',
        tested: 'BTCUSD: profit factor 1.50, 50 trades, max drawdown 20.7%. Net return, 1 year: BTC +31.3%, ETH −12.6%, SOL −10.6%, XRP −1.5%.',
    rr: 4,
        rrTested: 'BTCUSD: 27 trades, win rate 22%, max drawdown 10.2%. Net return, 1 year: BTC +1.4%, ETH +16.5%, SOL +0.4%, XRP −3.7%.',
        source: `//@version=5
${HEADER('Slow RSI momentum')}
len = input.int(224, "RSI length")
upLvl = input.int(55, "Long above")
dnLvl = input.int(45, "Short below")
r = ta.rsi(close, len)

if ta.crossover(r, upLvl)
    strategy.entry("Long", strategy.long)
if ta.crossunder(r, dnLvl)
    strategy.entry("Short", strategy.short)
if strategy.position_size > 0 and r < 50
    strategy.close("Long", comment="RSI < 50")
if strategy.position_size < 0 and r > 50
    strategy.close("Short", comment="RSI > 50")
`,
    },
];

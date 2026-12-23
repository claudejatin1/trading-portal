import type { Draft } from '../core/types';

/** Candles and price action, volatility cycles, several timeframes, and two-market strategies. */
export const PRICE: Draft[] = [
    {
        name: 'Inside Bar Break',
        cat: 'Price Action',
        tf: 60,
        ses: 'full',
        idea: 'A candle that fits inside the one before it is a pause. Trade the break of the larger candle.',
        about: 'An inside bar shows both sides waiting. The outer candle, called the mother bar, sets the limits. The 50 EMA picks which breaks to take, and a break that takes too long is ignored.',
        good: ['loVol', 'up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { wait: [4, 'Break within, candles', 1, 12], trend: [50, 'Trend EMA', 20, 200] },
        code: `
            eTrend = ta.ema(close, trend)
            inside = high < high[1] and low > low[1]
            mTop = ta.valuewhen(inside, high[1], 0)
            mBot = ta.valuewhen(inside, low[1], 0)
            since = ta.barssince(inside)
            fresh = since >= 1 and since <= wait
            long = fresh and close > mTop and close[1] <= mTop and close > eTrend
            short = fresh and close < mBot and close[1] >= mBot and close < eTrend
            stopLong = (mTop + mBot) / 2
            stopShort = (mTop + mBot) / 2`,
        rules: ['A candle forms fully inside the candle before it', 'Within {wait} candles, price closes {above the high|below the low} of the outer candle', 'Price is {above|below} EMA {trend}'],
        stop: { type: 'level', x: 0.25, what: 'the middle of the outer candle' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price returns to the middle of the outer candle.',
        show: 'mTop=Mother bar high; mBot=Mother bar low; eTrend=Trend EMA',
    },
    {
        name: 'Three-Bar Play',
        cat: 'Price Action',
        tf: 3,
        ses: 'day',
        idea: 'One big candle, one small resting candle near its top, then go.',
        about: 'The big candle shows urgency. The small one shows nobody wants to sell it back. When the third candle breaks both highs, the stop can sit just under the small candle.',
        good: ['volUp', 'hiVol', 'up', 'down'],
        on: ['crypto', 'index', 'stocks'],
        p: { big: [1.2, 'Big candle body, × ATR', 0.7, 3, 0.1], rest: [60, 'Rest candle size, % of big one', 20, 80, 5] },
        code: `
            rng = high - low
            bigUp = close[2] - open[2] > atr[2] * big
            bigDn = open[2] - close[2] > atr[2] * big
            small = rng[1] <= rng[2] * rest / 100
            upperHalf = low[1] >= (open[2] + close[2]) / 2
            lowerHalf = high[1] <= (open[2] + close[2]) / 2
            long = bigUp and small and upperHalf and close > math.max(high[1], high[2])
            short = bigDn and small and lowerHalf and close < math.min(low[1], low[2])
            stopLong = low[1]
            stopShort = high[1]`,
        rules: ['Two candles ago: a {green|red} candle with a body over {big} ATR', 'One candle ago: a rest candle no larger than {rest}% of it, in its {upper|lower} half', 'Now: a close {above both highs|below both lows}'],
        stop: { type: 'level', x: 0.15, what: 'the {low|high} of the resting candle' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price breaks the other side of the resting candle.',
        show: '',
    },
    {
        name: 'Failed Breakout Trap',
        cat: 'Price Action',
        tf: 10,
        ses: 'full',
        idea: 'When a 20-candle breakout reverses below its own starting candle, trade with the reversal.',
        about: 'A breakout candle should be defended. If price closes below that candle within a few bars, everyone who bought the breakout is losing at once, and their exits add to the fall.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { brk: [20, 'Breakout length', 10, 60], wait: [5, 'Fail within, candles', 1, 15] },
        code: `
            hh = ta.highest(high, brk)
            ll = ta.lowest(low, brk)
            breakUp = close > hh[1] and close[1] <= hh[2]
            breakDn = close < ll[1] and close[1] >= ll[2]
            upLow = ta.valuewhen(breakUp, low, 0)
            dnHigh = ta.valuewhen(breakDn, high, 0)
            sinceUp = ta.barssince(breakUp)
            sinceDn = ta.barssince(breakDn)
            highN = ta.highest(high, wait)
            lowN = ta.lowest(low, wait)
            long = sinceDn >= 1 and sinceDn <= wait and close > dnHigh and close[1] <= dnHigh
            short = sinceUp >= 1 and sinceUp <= wait and close < upLow and close[1] >= upLow
            stopLong = lowN
            stopShort = highN`,
        rules: ['Price closes {below|above} its {brk}-candle range', 'Within {wait} candles, it closes {above the high|below the low} of that breakout candle'],
        stop: { type: 'level', x: 0.25, what: 'the {lowest low|highest high} of the last {wait} candles' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price makes a new extreme in the breakout direction.',
        show: 'hh=Range high; ll=Range low',
    },
    {
        name: 'Engulfing at the 20 EMA',
        cat: 'Candlestick Patterns',
        tf: 15,
        ses: 'full',
        idea: 'Take an engulfing candle only where it matters: at the 20 EMA, in a trend.',
        about: 'An engulfing candle alone means little. When it appears during a pullback to the 20 EMA and the 50 EMA agrees on the trend, it shows buyers taking back control at a sensible price.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { fast: [20, 'Pullback EMA', 8, 50], slow: [50, 'Trend EMA', 30, 200] },
        code: `
            eFast = ta.ema(close, fast)
            eSlow = ta.ema(close, slow)
            bull = close[1] < open[1] and close > open[1] and open <= close[1]
            bear = close[1] > open[1] and close < open[1] and open >= close[1]
            touchLo = math.min(low, low[1]) <= eFast
            touchHi = math.max(high, high[1]) >= eFast
            long = bull and touchLo and close > eFast and eFast > eSlow
            short = bear and touchHi and close < eFast and eFast < eSlow
            stopLong = math.min(low, low[1])
            stopShort = math.max(high, high[1])`,
        rules: ['EMA {fast} is {above|below} EMA {slow}', 'A {green|red} candle covers the whole body of the {red|green} candle before it', 'One of the two touches EMA {fast} and the close is {above|below} it'],
        stop: { type: 'level', x: 0.3, what: 'the {low|high} of the two candles' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price breaks the other side of the pattern.',
        show: 'eFast=Pullback EMA; eSlow=Trend EMA',
    },
    {
        name: 'Hammer and Shooting Star',
        cat: 'Candlestick Patterns',
        tf: 30,
        ses: 'full',
        idea: 'A long lower wick at a 20-candle low shows sellers tried and failed.',
        about: 'The shape only counts at an extreme. The lower wick has to be at least twice the body and much longer than the upper one, and the candle has to be a normal size, so tiny dojis are ignored.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { brk: [20, 'Extreme over, candles', 5, 60], ratio: [2, 'Wick to body, at least', 1, 5, 0.25], size: [0.8, 'Candle size, × ATR', 0.3, 2, 0.1] },
        code: `
            ll = ta.lowest(low, brk)
            hh = ta.highest(high, brk)
            body = math.abs(close - open)
            lowerWick = math.min(open, close) - low
            upperWick = high - math.max(open, close)
            big = high - low > atr * size
            long = low <= ll and big and lowerWick >= body * ratio and lowerWick >= upperWick * 2
            short = high >= hh and big and upperWick >= body * ratio and upperWick >= lowerWick * 2
            stopLong = low
            stopShort = high`,
        rules: ['The candle makes a {brk}-candle {low|high}', 'Its {lower|upper} wick is at least {ratio}× its body and twice the other wick', 'The candle is larger than {size} ATR'],
        stop: { type: 'level', x: 0.25, what: 'the end of the wick' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price trades beyond the wick.',
        show: '',
    },
    {
        name: 'Morning and Evening Star',
        cat: 'Candlestick Patterns',
        tf: 60,
        ses: 'full',
        idea: 'Strong fall, small pause, strong rise: three candles that show control changing hands.',
        about: 'The first candle is a clear sell-off. The second barely moves. The third closes above the middle of the first, which means more than half of the damage was repaired in one candle.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { big: [0.8, 'First candle body, × ATR', 0.4, 2, 0.1], small: [0.35, 'Middle candle body, × ATR', 0.1, 0.8, 0.05] },
        code: `
            body = math.abs(close - open)
            mid1 = (open[2] + close[2]) / 2
            pause = body[1] < atr[1] * small
            low3 = ta.lowest(low, 3)
            high3 = ta.highest(high, 3)
            long = open[2] - close[2] > atr[2] * big and pause and close > open and close > mid1
            short = close[2] - open[2] > atr[2] * big and pause and close < open and close < mid1
            stopLong = low3
            stopShort = high3`,
        rules: ['First: a {red|green} candle with a body over {big} ATR', 'Second: a small candle with a body under {small} ATR', 'Third: a {green|red} candle that closes past the middle of the first'],
        stop: { type: 'level', x: 0.25, what: 'the {lowest low|highest high} of the three candles' },
        target: { type: 'rr', x: 2 },
        wrong: 'The {low|high} of the pattern breaks.',
        show: '',
    },
    {
        name: 'Three Soldiers, Three Crows',
        cat: 'Candlestick Patterns',
        tf: 120,
        ses: 'full',
        idea: 'Three strong candles in a row out of a quiet period start a move worth joining.',
        about: 'Each candle has to close near its high and above the last one. The pattern is taken only if the first candle started below the 50 SMA, so it marks the start of a move and not the end of one.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { strong: [30, 'Close within strongest, %', 10, 50, 5], base: [50, 'Base SMA', 20, 150] },
        code: `
            sBase = ta.sma(close, base)
            rng = high - low
            soldier = close > open and close > close[1] and high - close <= rng * strong / 100
            crow = close < open and close < close[1] and close - low <= rng * strong / 100
            long = soldier and soldier[1] and soldier[2] and not soldier[3] and open[2] < sBase[2]
            short = crow and crow[1] and crow[2] and not crow[3] and open[2] > sBase[2]`,
        rules: ['Three {green|red} candles in a row, each closing {higher|lower} than the last', 'Each closes in the {top|bottom} {strong}% of its range', 'The first one opened {below|above} SMA {base}'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 1.8 },
        wrong: 'Price gives back all three candles.',
        show: 'sBase=Base SMA',
    },
    {
        name: 'NR7 Range Break',
        cat: 'Volatility Expansion',
        tf: 30,
        ses: 'full',
        idea: 'The narrowest candle in seven is a coiled spring. Trade its break.',
        about: "Toby Crabel's NR7. A very narrow range is followed by a wider one more often than not. The pattern has no view on direction, so it takes whichever side closes first, within three candles.",
        good: ['loVol', 'volDn'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { len: [7, 'Narrowest of, candles', 4, 20], wait: [3, 'Break within, candles', 1, 10] },
        code: `
            rng = high - low
            narrowest = ta.lowest(rng, len)
            nr = rng <= narrowest
            nTop = ta.valuewhen(nr, high, 0)
            nBot = ta.valuewhen(nr, low, 0)
            since = ta.barssince(nr)
            fresh = since >= 1 and since <= wait
            long = fresh and close > nTop and close[1] <= nTop
            short = fresh and close < nBot and close[1] >= nBot
            stopLong = nBot
            stopShort = nTop`,
        rules: ['A candle has the smallest range of the last {len}', 'Within {wait} candles, price closes {above its high|below its low}'],
        stop: { type: 'level', x: 0.25, what: 'the other side of the narrow candle' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price breaks the other side of the narrow candle.',
        show: 'nTop=Narrow candle high; nBot=Narrow candle low',
    },
    {
        name: 'Historical Volatility Coil',
        cat: 'Volatility Expansion',
        tf: 240,
        ses: 'full',
        idea: 'When the last day has been half as active as the last few weeks, trade the breakout.',
        about: 'This compares 6-candle volatility with 100-candle volatility. A ratio under one half is rare and means the market is unusually calm for its own standards, which seldom lasts.',
        good: ['loVol', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { quick: [6, 'Short volatility', 4, 20], slow: [100, 'Long volatility', 50, 250], ratio: [0.5, 'Coil below ratio', 0.2, 0.9, 0.05] },
        code: `
            ret = math.log(close / close[1])
            coil = ta.stdev(ret, quick) / ta.stdev(ret, slow)
            hh = ta.highest(high, quick)
            ll = ta.lowest(low, quick)
            long = coil[1] < ratio and close > hh[1]
            short = coil[1] < ratio and close < ll[1]`,
        rules: ['Volatility over {quick} candles was less than {ratio}× that of {slow} candles', 'The candle closes {above|below} the {quick}-candle range'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price goes back inside the quiet range.',
        show: 'hh=Range high; ll=Range low',
        osc: 'coil=Volatility ratio',
        marks: [0.5],
    },
    {
        name: '1-Minute Pullback, 5-Minute Trend',
        cat: 'Multi-Timeframe Confluence',
        tf: 1,
        ses: 'early',
        idea: 'The 5-minute chart gives the direction, the 1-minute chart gives the entry.',
        about: 'While the 5-minute EMAs are stacked, dips on the 1-minute chart are chances to join. The entry waits for a dip below the 20 EMA to end with a close above the previous candle.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index'],
        p: { trendTf: ['tf', 5, 'Trend timeframe'], fast: [9, 'Trend fast EMA', 5, 30], slow: [21, 'Trend slow EMA', 12, 80], dip: [20, 'Dip EMA', 8, 60] },
        code: `
            bigFast = htf(trendTf, ta.ema(close, fast))
            bigSlow = htf(trendTf, ta.ema(close, slow))
            eDip = ta.ema(close, dip)
            low5 = ta.lowest(low, 5)
            high5 = ta.highest(high, 5)
            long = bigFast > bigSlow and close[1] < eDip[1] and close > eDip and close > high[1]
            short = bigFast < bigSlow and close[1] > eDip[1] and close < eDip and close < low[1]
            stopLong = low5
            stopShort = high5`,
        rules: ['On the {trendTf} chart, EMA {fast} is {above|below} EMA {slow}', 'The previous candle closed {below|above} EMA {dip} on this chart', 'This candle closes back {above|below} it and {above the previous high|below the previous low}'],
        stop: { type: 'level', x: 0.4, what: 'the {lowest low|highest high} of the last 5 candles' },
        target: { type: 'rr', x: 1.8 },
        wrong: 'The 5-minute averages cross.',
        show: 'eDip=Dip EMA; bigFast=Trend fast EMA; bigSlow=Trend slow EMA',
    },
    {
        name: '5-Minute Break, 15-Minute MACD',
        cat: 'Multi-Timeframe Confluence',
        tf: 5,
        ses: 'full',
        idea: 'Take 5-minute breakouts only when 15-minute momentum is already on that side.',
        about: 'A one-hour high on the 5-minute chart happens many times a day. The 15-minute MACD histogram and EMA act as a filter, so only breakouts with larger momentum behind them count.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { trendTf: ['tf', 15, 'Trend timeframe'], brk: [12, 'Breakout length', 5, 60], trend: [20, 'Trend EMA', 10, 100] },
        code: `
            bigHist = htf(trendTf, ta.ema(close, 12) - ta.ema(close, 26) - ta.ema(ta.ema(close, 12) - ta.ema(close, 26), 9))
            bigSide = htf(trendTf, close - ta.ema(close, trend))
            hh = ta.highest(high, brk)
            ll = ta.lowest(low, brk)
            long = bigHist > 0 and bigSide > 0 and close > hh[1] and close[1] <= hh[2]
            short = bigHist < 0 and bigSide < 0 and close < ll[1] and close[1] >= ll[2]`,
        rules: ['On the {trendTf} chart, the MACD histogram is {above|below} zero and price is {above|below} EMA {trend}', 'On this chart, the candle closes {above|below} the {brk}-candle range'],
        stop: { type: 'atr', x: 1.8 },
        target: { type: 'rr', x: 2 },
        wrong: 'The larger MACD histogram changes sign.',
        show: 'hh=Range high; ll=Range low',
    },
    {
        name: '15-Minute Stochastic, 1-Hour Trend',
        cat: 'Multi-Timeframe Confluence',
        tf: 15,
        ses: 'full',
        idea: 'With the hourly trend up, buy when the 15-minute stochastic turns up from oversold.',
        about: 'A stochastic gives many false signals on its own. The hourly 50 EMA removes the ones against the main move, and what is left are pullback entries.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { trendTf: ['tf', 60, 'Trend timeframe'], trend: [50, 'Trend EMA', 20, 200], len: [14, 'Stochastic length', 5, 40], zone: [25, 'Oversold level', 10, 40] },
        code: `
            bias = htf(trendTf, close - ta.ema(close, trend))
            k = ta.sma(ta.stoch(close, high, low, len), 3)
            d = ta.sma(k, 3)
            crossUp = ta.crossover(k, d)
            crossDn = ta.crossunder(k, d)
            long = bias > 0 and crossUp and k[1] < zone
            short = bias < 0 and crossDn and k[1] > 100 - zone`,
        rules: ['On the {trendTf} chart, price is {above|below} EMA {trend}', 'The stochastic ({len}) was {below {zone}|above {100-zone}}', 'Its fast line crosses {above|below} its slow line'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        wrong: 'The hourly close moves to the other side of the trend EMA.',
        show: '',
        osc: 'k=Stochastic fast; d=Stochastic slow',
        marks: [25, 75],
    },
    {
        name: '30-Minute Swing, 4-Hour Trend',
        cat: 'Multi-Timeframe Confluence',
        tf: 30,
        ses: 'full',
        idea: 'When the 4-hour averages point up, buy the 30-minute RSI recovering through 50.',
        about: 'RSI falling under 42 and then crossing back above 50 describes a complete pullback in one number. The 4-hour 20 and 50 EMAs make sure it is a pullback and not a reversal.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { trendTf: ['tf', 240, 'Trend timeframe'], len: [14, 'RSI length', 7, 30], dip: [42, 'Pullback level', 30, 48] },
        code: `
            bias = htf(trendTf, ta.ema(close, 20) - ta.ema(close, 50))
            r = ta.rsi(close, len)
            rLow = ta.lowest(r, 12)
            rHigh = ta.highest(r, 12)
            crossUp = ta.crossover(r, 50)
            crossDn = ta.crossunder(r, 50)
            long = bias > 0 and crossUp and rLow < dip
            short = bias < 0 and crossDn and rHigh > 100 - dip`,
        rules: ['On the {trendTf} chart, EMA 20 is {above|below} EMA 50', 'RSI({len}) was {below {dip}|above {100-dip}} within the last 12 candles', 'RSI crosses back {above|below} 50'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2.5 },
        wrong: 'The 4-hour averages cross.',
        show: '',
        osc: 'r=RSI',
        marks: [42, 50, 58],
    },
    {
        name: 'Elder Triple Screen',
        cat: 'Multi-Timeframe Confluence',
        tf: 60,
        ses: 'full',
        idea: 'Tide, wave and ripple: the big trend, a pullback against it, and a break to enter.',
        about: "Alexander Elder's method. Screen one is the slope of the 4-hour MACD histogram. Screen two waits for the force index to go against it. Screen three enters when price breaks the previous candle.",
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { trendTf: ['tf', 240, 'Trend timeframe'], force: [2, 'Force index length', 1, 13] },
        code: `
            tide = htf(trendTf, ta.ema(close, 12) - ta.ema(close, 26) - ta.ema(ta.ema(close, 12) - ta.ema(close, 26), 9))
            tideBefore = htf(trendTf, (ta.ema(close, 12) - ta.ema(close, 26) - ta.ema(ta.ema(close, 12) - ta.ema(close, 26), 9))[1])
            wave = ta.ema((close - close[1]) * volume, force)
            low3 = ta.lowest(low, 3)
            high3 = ta.highest(high, 3)
            long = tide > tideBefore and wave[1] < 0 and close > high[1]
            short = tide < tideBefore and wave[1] > 0 and close < low[1]
            stopLong = low3
            stopShort = high3`,
        rules: ['On the {trendTf} chart, the MACD histogram is {rising|falling}', 'The {force}-candle force index was {negative|positive} on the previous candle', 'The candle closes {above the previous high|below the previous low}'],
        stop: { type: 'level', x: 0.4, what: 'the {lowest low|highest high} of the last 3 candles' },
        target: { type: 'rr', x: 2 },
        wrong: 'The 4-hour histogram turns.',
        show: '',
        osc: 'wave=Force index',
        marks: [0],
    },
    {
        name: 'Pair Ratio Z-Score',
        cat: 'Statistical Arbitrage',
        tf: 15,
        ses: 'full',
        idea: 'When one coin gets unusually cheap against its partner, buy it and wait for the ratio to return.',
        about: 'BTC and ETH usually move together. This tracks the ratio between two markets and acts when it is more than two deviations from its average. Only the first market is traded here. A full arbitrage would also trade the second one the opposite way.',
        good: ['side', 'loVol'],
        on: ['crypto', 'stocks', 'index'],
        p: { len: [96, 'Average length', 30, 300], z0: [2, 'Entry stretch, deviations', 1, 4, 0.25] },
        pair: true,
        code: `
            other = pair(close)
            ratio = math.log(close / other)
            z = (ratio - ta.sma(ratio, len)) / ta.stdev(ratio, len)
            long = z > -z0 and z[1] <= -z0
            short = z < z0 and z[1] >= z0
            exitLong = z >= 0
            exitShort = z <= 0`,
        rules: ['The price ratio to the second market was {z0} deviations {below|above} its {len}-candle average', 'It has just started to come back'],
        exit: 'The ratio reaches its average',
        stop: { type: 'atr', x: 3 },
        target: { type: 'none' },
        limit: 192,
        opp: 'exit',
        wrong: 'The two markets stop moving together.',
        show: '',
        osc: 'z=Ratio stretch (deviations)',
        marks: [-2, 0, 2],
    },
    {
        name: 'Beta-Residual Reversion',
        cat: 'Statistical Arbitrage',
        tf: 5,
        ses: 'full',
        idea: "Remove the part of the move explained by the second market. If what's left is extreme, fade it.",
        about: 'If ETH usually moves 1.2 times as much as BTC and BTC is flat, then a sharp ETH drop is its own noise. That leftover part tends to fade faster than a move shared by both. The trade needs the two to be clearly linked.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'stocks', 'index'],
        p: { look: [120, 'Link measured over, candles', 40, 400], sumN: [12, 'Leftover over, candles', 3, 48], z0: [2.5, 'Entry stretch, deviations', 1, 4, 0.25], link: [0.5, 'Least correlation', 0.1, 0.95, 0.05] },
        pair: true,
        code: `
            mine = ta.roc(close, 1)
            theirs = pair(ta.roc(close, 1))
            corr = ta.correlation(mine, theirs, look)
            beta = corr * ta.stdev(mine, look) / ta.stdev(theirs, look)
            left = math.sum(mine - beta * theirs, sumN)
            z = left / ta.stdev(left, look)
            long = corr > link and z > -z0 and z[1] <= -z0
            short = corr > link and z < z0 and z[1] >= z0
            exitLong = z >= 0
            exitShort = z <= 0`,
        rules: ['The two markets have a correlation above {link} over {look} candles', 'The part of the last {sumN} candles not explained by the second market was {z0} deviations {low|high}', 'It has just started to come back'],
        exit: 'The leftover move returns to zero',
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        limit: 48,
        opp: 'exit',
        wrong: 'The correlation breaks down.',
        show: '',
        osc: 'z=Leftover (deviations)',
        marks: [-2.5, 0, 2.5],
    },
    {
        name: 'Lead-Lag Catch-Up',
        cat: 'Statistical Arbitrage',
        tf: 1,
        ses: 'full',
        idea: 'When the leader jumps and the follower has not moved yet, trade the follower.',
        about: 'One market often reacts a little later than another. A large 3-minute move in the second market with almost none in this one leaves a short window to catch up. It is most useful on smaller coins with BTC as the leader.',
        good: ['volUp', 'hiVol'],
        on: ['crypto'],
        p: { n: [3, 'Move over, candles', 1, 10], jump: [2.5, 'Leader move, deviations', 1, 5, 0.25], lag: [0.8, 'Follower move at most, deviations', 0.1, 2, 0.1] },
        pair: true,
        code: `
            lead = pair(ta.roc(close, n))
            leadSd = pair(ta.stdev(ta.roc(close, n), 120))
            mine = ta.roc(close, n)
            mineSd = ta.stdev(mine, 120)
            long = lead > leadSd * jump and mine < mineSd * lag and mine > -mineSd
            short = lead < -leadSd * jump and mine > -mineSd * lag and mine < mineSd`,
        rules: ['The second market {rose|fell} by more than {jump} deviations in {n} candles', 'This market moved by less than {lag} deviations in the same direction'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 1.5 },
        limit: 15,
        wrong: 'The leader gives back its move.',
        show: '',
    },
];

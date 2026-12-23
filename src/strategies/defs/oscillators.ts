import type { Draft } from '../core/types';

/** RSI, MACD, Bollinger, mean reversion and money flow. */
export const OSCILLATORS: Draft[] = [
    {
        name: 'RSI Regular Divergence',
        cat: 'RSI Divergence',
        tf: 15,
        ses: 'full',
        idea: 'Price makes a new low but RSI does not: sellers are running out.',
        about: 'The strategy compares the last two confirmed swing lows. A lower price with a higher RSI shows the second push down had less force. Mirrored for highs. Swings are confirmed late on purpose, so signals never repaint.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { len: [14, 'RSI length', 5, 30], swing: [5, 'Swing size', 3, 10], zone: [40, 'RSI must be this low (or high)', 25, 50], gap: [60, 'Most candles between swings', 20, 120] },
        code: `
            r = ta.rsi(close, len)
            pl = ta.pivotlow(low, swing, swing)
            ph = ta.pivothigh(high, swing, swing)
            isPl = not na(pl)
            isPh = not na(ph)
            prevLow = ta.valuewhen(isPl, pl, 1)
            prevHigh = ta.valuewhen(isPh, ph, 1)
            rAtSwing = r[swing]
            prevLowR = ta.valuewhen(isPl, rAtSwing, 1)
            prevHighR = ta.valuewhen(isPh, rAtSwing, 1)
            sinceLow = ta.barssince(isPl[1])
            sinceHigh = ta.barssince(isPh[1])
            long = isPl and pl < prevLow and rAtSwing > prevLowR and rAtSwing < zone and sinceLow < gap
            short = isPh and ph > prevHigh and rAtSwing < prevHighR and rAtSwing > 100 - zone and sinceHigh < gap
            stopLong = pl
            stopShort = ph`,
        rules: ['A swing {low|high} is confirmed {swing} candles after it formed', 'It is {lower|higher} than the previous swing {low|high}', 'RSI({len}) at the new swing is {higher|lower} than at the previous one', 'RSI at the swing was in the {low|high} zone'],
        stop: { type: 'level', x: 0.3, what: 'the new swing {low|high}' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price breaks the swing that formed the divergence.',
        show: '',
        osc: 'r=RSI',
        marks: [30, 70],
    },
    {
        name: 'RSI Hidden Divergence',
        cat: 'RSI Divergence',
        tf: 30,
        ses: 'full',
        idea: 'In an uptrend, price holds a higher low while RSI dips lower: the pullback is over.',
        about: 'Hidden divergence is the trend-following twin of the regular kind. RSI has reset further than price has fallen, which often marks the end of a pullback.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [14, 'RSI length', 5, 30], swing: [4, 'Swing size', 3, 10], trend: [100, 'Trend EMA', 50, 300] },
        code: `
            r = ta.rsi(close, len)
            eTrend = ta.ema(close, trend)
            pl = ta.pivotlow(low, swing, swing)
            ph = ta.pivothigh(high, swing, swing)
            isPl = not na(pl)
            isPh = not na(ph)
            prevLow = ta.valuewhen(isPl, pl, 1)
            prevHigh = ta.valuewhen(isPh, ph, 1)
            rAtSwing = r[swing]
            prevLowR = ta.valuewhen(isPl, rAtSwing, 1)
            prevHighR = ta.valuewhen(isPh, rAtSwing, 1)
            long = isPl and pl > prevLow and rAtSwing < prevLowR and close > eTrend
            short = isPh and ph < prevHigh and rAtSwing > prevHighR and close < eTrend
            stopLong = pl
            stopShort = ph`,
        rules: ['Price is {above|below} EMA {trend}', 'A confirmed swing {low is higher|high is lower} than the previous one', 'RSI({len}) at that swing is {lower|higher} than at the previous one'],
        stop: { type: 'level', x: 0.4, what: 'the new swing {low|high}' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price breaks the swing and closes on the wrong side of the trend EMA.',
        show: 'eTrend=Trend EMA',
        osc: 'r=RSI',
        marks: [50],
    },
    {
        name: 'RSI 60/40 Thrust',
        cat: 'RSI Momentum',
        tf: 10,
        ses: 'full',
        idea: 'Treat RSI crossing 60 as strength to join, not as a warning.',
        about: 'In trending markets RSI spends its time between 40 and 80. A push through 60 with the 50 EMA rising often starts the next leg. The trade leaves when RSI loses its momentum.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [14, 'RSI length', 5, 30], push: [60, 'Buy above RSI', 52, 75], out: [45, 'Leave below RSI', 30, 55], trend: [50, 'Trend EMA', 20, 150] },
        code: `
            r = ta.rsi(close, len)
            eTrend = ta.ema(close, trend)
            crossUp = ta.crossover(r, push)
            crossDn = ta.crossunder(r, 100 - push)
            long = crossUp and close > eTrend and eTrend > eTrend[3]
            short = crossDn and close < eTrend and eTrend < eTrend[3]
            exitLong = r < out
            exitShort = r > 100 - out`,
        rules: ['RSI({len}) crosses {above {push}|below {100-push}}', 'Price is {above|below} EMA {trend}, which is {rising|falling}'],
        exit: 'RSI {drops below {out}|climbs above {100-out}}',
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 3 },
        wrong: 'RSI falls back into the middle of its range.',
        show: 'eTrend=Trend EMA',
        osc: 'r=RSI',
        marks: [40, 60],
    },
    {
        name: 'Stochastic RSI Reset',
        cat: 'RSI Momentum',
        tf: 1,
        ses: 'morning',
        idea: 'Scalp the moment a short pause in a trend ends.',
        about: 'Stochastic RSI swings from 0 to 100 on every small pause. When it turns up from the bottom while price holds above a rising average, the pause is over. Built for quick trades, so charges matter a lot here.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index'],
        p: { len: [14, 'RSI and stochastic length', 7, 30], lowLvl: [20, 'Reset level', 5, 35], trend: [50, 'Trend EMA', 20, 150] },
        code: `
            r = ta.rsi(close, len)
            k = ta.sma(ta.stoch(r, r, r, len), 3)
            d = ta.sma(k, 3)
            eTrend = ta.ema(close, trend)
            crossUp = ta.crossover(k, d)
            crossDn = ta.crossunder(k, d)
            long = crossUp and k[1] < lowLvl and close > eTrend and eTrend > eTrend[5]
            short = crossDn and k[1] > 100 - lowLvl and close < eTrend and eTrend < eTrend[5]`,
        rules: ['Price is {above a rising|below a falling} EMA {trend}', 'Stochastic RSI was {below {lowLvl}|above {100-lowLvl}}', 'Its fast line crosses {above|below} its slow line'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 1.5 },
        wrong: 'Price closes on the wrong side of the trend EMA.',
        show: 'eTrend=Trend EMA',
        osc: 'k=Stoch RSI fast; d=Stoch RSI slow',
        marks: [20, 80],
    },
    {
        name: 'MACD Zero-Line Continuation',
        cat: 'MACD Crossover',
        tf: 10,
        ses: 'full',
        idea: 'Take only the MACD crosses that happen on the trend side of zero.',
        about: 'A bullish cross above zero means momentum dipped inside an uptrend and is turning up again. Crosses on the wrong side of zero go against the trend and are ignored.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { fast: [12, 'Fast EMA', 5, 30], slow: [26, 'Slow EMA', 15, 80], sig: [9, 'Signal', 3, 25] },
        code: `
            [macd, signal, hist] = ta.macd(close, fast, slow, sig)
            crossUp = ta.crossover(macd, signal)
            crossDn = ta.crossunder(macd, signal)
            long = crossUp and macd > 0
            short = crossDn and macd < 0`,
        rules: ['MACD ({fast}, {slow}) is {above|below} zero', 'It crosses {above|below} its signal line ({sig})'],
        stop: { type: 'atr', x: 1.8 },
        target: { type: 'rr', x: 2 },
        wrong: 'MACD drops through zero.',
        show: '',
        osc: 'macd=MACD; signal=Signal; hist=Histogram',
        marks: [0],
    },
    {
        name: 'MACD Histogram Turn',
        cat: 'MACD Crossover',
        tf: 60,
        ses: 'full',
        idea: 'Buy the first uptick of a falling histogram inside an uptrend.',
        about: 'The histogram turns before the MACD lines cross. Three falling bars below zero followed by a rise shows selling pressure easing, which gives an earlier entry than the cross.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { fast: [12, 'Fast EMA', 5, 30], slow: [26, 'Slow EMA', 15, 80], sig: [9, 'Signal', 3, 25], trend: [50, 'Trend EMA', 20, 200] },
        code: `
            [macd, signal, hist] = ta.macd(close, fast, slow, sig)
            eTrend = ta.ema(close, trend)
            long = hist < 0 and hist > hist[1] and hist[1] < hist[2] and hist[2] < hist[3] and close > eTrend
            short = hist > 0 and hist < hist[1] and hist[1] > hist[2] and hist[2] > hist[3] and close < eTrend`,
        rules: ['Price is {above|below} EMA {trend}', 'The MACD histogram is {below|above} zero and {fell|rose} for at least two bars', 'It now ticks {up|down}'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        wrong: 'The histogram makes a new extreme.',
        show: 'eTrend=Trend EMA',
        osc: 'hist=Histogram',
        marks: [0],
    },
    {
        name: 'Bollinger Re-Entry Fade',
        cat: 'Bollinger Band Reversal',
        tf: 15,
        ses: 'full',
        idea: 'When price closes outside the band and then back inside, trade the return to the middle.',
        about: 'In a market without a trend, closes outside the bands rarely last. The strategy waits for the close back inside and skips the trade when ADX shows a real trend.',
        good: ['side', 'loVol'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { len: [20, 'Band length', 10, 60], mult: [2, 'Band width', 1, 3.5, 0.25], adxMax: [25, 'Highest ADX', 15, 45] },
        code: `
            [mid, bUp, bLo] = ta.bb(close, len, mult)
            [diUp, diDn, adx] = ta.dmi(14, 14)
            low3 = ta.lowest(low, 3)
            high3 = ta.highest(high, 3)
            long = close[1] < bLo[1] and close > bLo and adx < adxMax
            short = close[1] > bUp[1] and close < bUp and adx < adxMax
            stopLong = low3
            stopShort = high3
            targetLong = mid
            targetShort = mid`,
        rules: ['The previous candle closed {below the lower|above the upper} Bollinger Band ({len}, {mult})', 'This candle closes back inside', 'ADX is below {adxMax}'],
        stop: { type: 'level', x: 0.5, what: 'the {lowest low|highest high} of the last 3 candles' },
        target: { type: 'level', x: 1, what: 'the middle band' },
        wrong: 'Price closes outside the band again.',
        show: 'bUp=Upper band; mid=Middle band; bLo=Lower band',
        osc: 'adx=ADX',
        marks: [25],
    },
    {
        name: 'Bollinger Double Bottom',
        cat: 'Bollinger Band Reversal',
        tf: 30,
        ses: 'full',
        idea: 'First low breaks the band, second low does not: buy the move back through the middle.',
        about: "John Bollinger's W pattern. The first low falls outside the lower band. The second low holds inside it, so the selling is weaker compared with recent movement. The middle band is the trigger. Mirrored as a double top.",
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [20, 'Band length', 10, 60], mult: [2, 'Band width', 1, 3.5, 0.25], swing: [3, 'Swing size', 2, 8], wait: [12, 'Trigger within, candles', 3, 30] },
        code: `
            [mid, bUp, bLo] = ta.bb(close, len, mult)
            pl = ta.pivotlow(low, swing, swing)
            ph = ta.pivothigh(high, swing, swing)
            isPl = not na(pl)
            isPh = not na(ph)
            lowOutside = pl < bLo[swing] ? 1 : 0
            highOutside = ph > bUp[swing] ? 1 : 0
            prevLowOutside = ta.valuewhen(isPl, lowOutside, 1)
            prevHighOutside = ta.valuewhen(isPh, highOutside, 1)
            bottom = isPl and prevLowOutside == 1 and lowOutside == 0
            topped = isPh and prevHighOutside == 1 and highOutside == 0
            sinceBottom = ta.barssince(bottom)
            sinceTop = ta.barssince(topped)
            crossUp = ta.crossover(close, mid)
            crossDn = ta.crossunder(close, mid)
            long = crossUp and sinceBottom <= wait
            short = crossDn and sinceTop <= wait
            stopLong = ta.valuewhen(bottom, pl, 0)
            stopShort = ta.valuewhen(topped, ph, 0)`,
        rules: ['A swing {low forms below the lower|high forms above the upper} band', 'The next swing {low|high} stays inside the band', 'Within {wait} candles, price closes {above|below} the middle band'],
        stop: { type: 'level', x: 0.3, what: 'the second swing {low|high}' },
        target: { type: 'rr', x: 2 },
        wrong: 'The second swing breaks.',
        show: 'bUp=Upper band; mid=Middle band; bLo=Lower band',
    },
    {
        name: 'Squeeze Release',
        cat: 'Bollinger Band Squeeze',
        tf: 15,
        ses: 'full',
        idea: 'Bollinger Bands inside the Keltner Channel means pressure is building. Trade the release.',
        about: 'When the Bollinger Bands shrink inside the Keltner Channel, volatility is unusually low. When they widen again, momentum decides the direction, and the trade leaves when momentum fades.',
        good: ['loVol', 'volUp', 'up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [20, 'Length', 10, 50], bbMult: [2, 'Bollinger width', 1, 3, 0.25], kcMult: [1.5, 'Keltner width', 1, 2.5, 0.25], hold: [6, 'Least candles squeezed', 3, 20] },
        code: `
            [bMid, bUp, bLo] = ta.bb(close, len, bbMult)
            [kMid, kUp, kLo] = ta.kc(close, len, kcMult)
            squeezed = bUp < kUp and bLo > kLo
            count = math.sum(squeezed ? 1 : 0, hold)
            hh = ta.highest(high, len)
            ll = ta.lowest(low, len)
            momentum = ta.linreg(close - ((hh + ll) / 2 + bMid) / 2, len, 0)
            release = not squeezed and count[1] == hold
            long = release and momentum > 0 and momentum > momentum[1]
            short = release and momentum < 0 and momentum < momentum[1]
            exitLong = momentum < momentum[1] and momentum[1] < momentum[2]
            exitShort = momentum > momentum[1] and momentum[1] > momentum[2]`,
        rules: ['The Bollinger Bands sat inside the Keltner Channel for at least {hold} candles', 'They have just moved outside it', 'Momentum is {positive and rising|negative and falling}'],
        exit: 'Momentum weakens for two candles in a row',
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        wrong: 'Momentum changes sign.',
        show: 'bUp=Bollinger upper; bLo=Bollinger lower; kUp=Keltner upper; kLo=Keltner lower',
        osc: 'momentum=Momentum',
        marks: [0],
    },
    {
        name: 'Narrowest Bands Breakout',
        cat: 'Bollinger Band Squeeze',
        tf: 60,
        ses: 'full',
        idea: 'Trade the first close outside the bands after they were the tightest in 120 candles.',
        about: 'Volatility moves in cycles: very quiet periods are followed by active ones. This measures how narrow the bands are against their own recent history, then lets price choose the direction.',
        good: ['loVol', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { len: [20, 'Band length', 10, 50], mult: [2, 'Band width', 1, 3, 0.25], look: [120, 'Compare with last, candles', 50, 300], fresh: [6, 'Tight within, candles', 1, 20] },
        code: `
            [mid, bUp, bLo] = ta.bb(close, len, mult)
            width = (bUp - bLo) / mid
            narrowest = ta.lowest(width, look)
            sinceTight = ta.barssince(width <= narrowest * 1.05)
            long = sinceTight <= fresh and close > bUp
            short = sinceTight <= fresh and close < bLo
            stopLong = mid
            stopShort = mid`,
        rules: ['Within the last {fresh} candles, the bands were the narrowest in {look} candles', 'The candle closes {above the upper|below the lower} band'],
        stop: { type: 'level', x: 0.25, what: 'the middle band' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price closes back at the middle band.',
        show: 'bUp=Upper band; mid=Middle band; bLo=Lower band',
        osc: 'width=Band width',
    },
    {
        name: 'Rate-of-Change Thrust',
        cat: 'Momentum Trading',
        tf: 30,
        ses: 'full',
        idea: 'Join moves faster than 95% of the last 200 candles.',
        about: 'Instead of a fixed threshold, this ranks the current speed of price against its own history. Only unusually strong moves with above-average volume count.',
        good: ['hiVol', 'volUp', 'up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [12, 'Speed over, candles', 4, 40], look: [200, 'Rank against, candles', 80, 400], top: [95, 'Rank needed', 80, 99] },
        code: `
            speed = ta.roc(close, len)
            rank = ta.percentrank(speed, look)
            volAvg = ta.sma(volume, 20)
            long = rank >= top and rank[1] < top and volume > volAvg
            short = rank <= 100 - top and rank[1] > 100 - top and volume > volAvg`,
        rules: ['The {len}-candle change ranks in the {fastest rising|fastest falling} {100-top}% of the last {look} candles', 'Volume is above its 20-candle average'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        limit: 24,
        wrong: 'The move stalls and gives back its last few candles.',
        show: '',
        osc: 'rank=Speed rank',
        marks: [5, 95],
    },
    {
        name: 'RSI(2) Snapback',
        cat: 'Mean Reversion',
        tf: 60,
        ses: 'full',
        idea: 'In an uptrend, buy when the 2-period RSI is washed out and sell the bounce.',
        about: "Larry Connors' short-term reversal idea. A 2-period RSI below 10 is a sharp, brief dip. The 200 SMA keeps the trades with the trend, and the exit is the first close above the 5 SMA.",
        good: ['up', 'down', 'side'],
        on: ['crypto', 'index', 'stocks'],
        p: { len: [2, 'RSI length', 2, 6], lowLvl: [10, 'Buy below RSI', 2, 30], trend: [200, 'Trend SMA', 50, 300], out: [5, 'Exit SMA', 3, 20] },
        code: `
            r = ta.rsi(close, len)
            sTrend = ta.sma(close, trend)
            sOut = ta.sma(close, out)
            long = close > sTrend and r < lowLvl
            short = close < sTrend and r > 100 - lowLvl
            exitLong = close > sOut
            exitShort = close < sOut`,
        rules: ['Price is {above|below} SMA {trend}', 'RSI({len}) is {below {lowLvl}|above {100-lowLvl}}'],
        exit: 'The candle closes {above|below} SMA {out}',
        stop: { type: 'atr', x: 3 },
        target: { type: 'none' },
        limit: 24,
        opp: 'exit',
        wrong: 'The dip keeps going for a full day.',
        show: 'sTrend=Trend SMA; sOut=Exit SMA',
        osc: 'r=RSI(2)',
        marks: [10, 90],
    },
    {
        name: 'Three Straight Losers',
        cat: 'Mean Reversion',
        tf: 120,
        ses: 'full',
        idea: 'After three falling closes in an uptrend, buy and leave on the first green close.',
        about: 'A very plain counting rule with no indicator to tune. Runs of falling closes inside an uptrend tend to pause, and the strategy takes only that pause.',
        good: ['up', 'down', 'side'],
        on: ['crypto', 'index', 'stocks'],
        p: { run: [3, 'Closes in a row', 2, 7], trend: [100, 'Trend SMA', 30, 300] },
        code: `
            sTrend = ta.sma(close, trend)
            fell = ta.falling(close, run)
            rose = ta.rising(close, run)
            long = fell and close > sTrend
            short = rose and close < sTrend
            exitLong = close > close[1]
            exitShort = close < close[1]`,
        rules: ['Price is {above|below} SMA {trend}', 'It has closed {lower|higher} {run} times in a row'],
        exit: 'The first {higher|lower} close',
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        limit: 10,
        opp: 'exit',
        wrong: 'The run continues past the stop.',
        show: 'sTrend=Trend SMA',
    },
    {
        name: 'Weak Close Reversion',
        cat: 'Mean Reversion',
        tf: 240,
        ses: 'full',
        idea: 'Buy candles that close at the very bottom of their range, sell when one closes near the top.',
        about: 'Internal bar strength (IBS) is where the close sits between the low and high, from 0 to 1. Very weak closes in an uptrend are often followed by a stronger candle.',
        good: ['up', 'down', 'side'],
        on: ['crypto', 'index', 'stocks'],
        p: { lowLvl: [0.15, 'Buy below IBS', 0.02, 0.4, 0.01], out: [0.7, 'Leave above IBS', 0.4, 0.95, 0.05], trend: [50, 'Trend SMA', 20, 200] },
        code: `
            ibs = (close - low) / (high - low)
            sTrend = ta.sma(close, trend)
            long = ibs < lowLvl and close > sTrend
            short = ibs > 1 - lowLvl and close < sTrend
            exitLong = ibs > out
            exitShort = ibs < 1 - out`,
        rules: ['Price is {above|below} SMA {trend}', 'The candle closes in the {bottom|top} {lowLvl*100}% of its range'],
        exit: 'A candle closes in the {top|bottom} part of its range',
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        limit: 6,
        opp: 'exit',
        wrong: 'Several weak closes in a row.',
        show: 'sTrend=Trend SMA',
        osc: 'ibs=Internal bar strength',
        marks: [0.15, 0.85],
    },
    {
        name: 'Variance-Ratio Z-Score',
        cat: 'Statistical Reversion',
        tf: 10,
        ses: 'full',
        idea: 'Fade a two-deviation stretch only when the market has been measured as mean-reverting.',
        about: 'The variance ratio compares 5-candle moves with 1-candle moves. Below 1, moves tend to cancel out, so stretches from the average usually return. Above 1, the market is trending and the strategy stays out.',
        good: ['side', 'loVol'],
        on: ['crypto', 'index', 'currency'],
        p: { len: [50, 'Average length', 20, 150], z0: [2, 'Stretch, deviations', 1, 3.5, 0.25], look: [120, 'Test over, candles', 60, 300], vrMax: [0.9, 'Highest variance ratio', 0.5, 1.2, 0.05] },
        code: `
            mean = ta.sma(close, len)
            z = (close - mean) / ta.stdev(close, len)
            s1 = ta.stdev(close - close[1], look)
            s5 = ta.stdev(close - close[5], look)
            vr = s5 * s5 / (5 * s1 * s1)
            long = vr < vrMax and z > -z0 and z[1] <= -z0
            short = vr < vrMax and z < z0 and z[1] >= z0
            exitLong = z >= 0
            exitShort = z <= 0`,
        rules: ['The variance ratio over {look} candles is below {vrMax}', 'Price was {z0} deviations {below|above} its {len}-candle average and has just come back inside'],
        exit: 'Price reaches the average',
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        limit: 50,
        opp: 'exit',
        wrong: 'The variance ratio climbs above 1: the market has started to trend.',
        show: 'mean=Average',
        osc: 'z=Stretch (deviations); vr=Variance ratio',
        marks: [-2, 0, 2],
    },
    {
        name: 'Williams %R Trend Dip',
        cat: 'Oscillator Pullback',
        tf: 3,
        ses: 'early',
        idea: 'After price touches its 20-candle low in an uptrend, buy the push back up.',
        about: '%R hits −100 only when price is at the bottom of its range. In a morning uptrend that is a full flush. The entry waits for the bounce to carry %R back above −80.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { len: [20, '%R length', 7, 40], flush: [92, 'Flush level', 80, 100], back: [80, 'Recovery level', 60, 90], trend: [100, 'Trend EMA', 50, 250] },
        code: `
            w = ta.wpr(len)
            eTrend = ta.ema(close, trend)
            sinceFlush = ta.barssince(w <= -flush)
            sincePeak = ta.barssince(w >= -(100 - flush))
            crossUp = ta.crossover(w, -back)
            crossDn = ta.crossunder(w, -(100 - back))
            long = crossUp and sinceFlush <= 5 and close > eTrend
            short = crossDn and sincePeak <= 5 and close < eTrend`,
        rules: ['Price is {above|below} EMA {trend}', 'Within the last 5 candles, Williams %R was at the {bottom|top} of its range', 'It crosses back {above −{back}|below −{100-back}}'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        wrong: 'Price closes on the wrong side of the trend EMA.',
        show: 'eTrend=Trend EMA',
        osc: 'w=Williams %R',
        marks: [-80, -20],
    },
    {
        name: 'Chaikin Money Flow Breakout',
        cat: 'Money Flow',
        tf: 60,
        ses: 'full',
        idea: 'Buy a new high only when money flow shows real buying behind it.',
        about: 'Chaikin Money Flow adds up volume, giving more weight to candles that close near their high. A breakout with strong positive flow has buyers behind it. One without is easy to fade.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [20, 'Money flow length', 10, 50], min: [0.1, 'Minimum flow', 0.02, 0.35, 0.01], brk: [10, 'Breakout length', 5, 50] },
        code: `
            flow = nz((2 * close - high - low) / (high - low)) * volume
            cmf = math.sum(flow, len) / math.sum(volume, len)
            hh = ta.highest(close, brk)
            ll = ta.lowest(close, brk)
            long = cmf > min and close > hh[1]
            short = cmf < -min and close < ll[1]`,
        rules: ['Chaikin Money Flow ({len}) is {above {min}|below −{min}}', 'The candle closes at a {brk}-candle {high|low}'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        wrong: 'Money flow changes sign.',
        show: '',
        osc: 'cmf=Money flow',
        marks: [0],
    },
    {
        name: 'Money Flow Exhaustion',
        cat: 'Money Flow',
        tf: 10,
        ses: 'full',
        idea: 'When MFI is washed out at a new low and turns back up, take the other side.',
        about: 'MFI is an RSI that also counts volume. An extreme reading at a new low means heavy selling has already happened. The strategy waits for MFI to recover before buying.',
        good: ['side', 'hiVol', 'volUp'],
        on: ['crypto', 'index', 'stocks'],
        p: { len: [14, 'MFI length', 7, 30], lowLvl: [20, 'Washed-out level', 5, 35], brk: [20, 'New low over, candles', 10, 60] },
        code: `
            m = ta.mfi(hlc3, len)
            ll = ta.lowest(low, brk)
            hh = ta.highest(high, brk)
            sinceLow = ta.barssince(low <= ll)
            sinceHigh = ta.barssince(high >= hh)
            crossUp = ta.crossover(m, lowLvl)
            crossDn = ta.crossunder(m, 100 - lowLvl)
            long = crossUp and sinceLow <= 5
            short = crossDn and sinceHigh <= 5
            stopLong = ll
            stopShort = hh`,
        rules: ['Price made a new {brk}-candle {low|high} within the last 5 candles', 'MFI({len}) crosses back {above {lowLvl}|below {100-lowLvl}}'],
        stop: { type: 'level', x: 0.4, what: 'the {brk}-candle {low|high}' },
        target: { type: 'rr', x: 1.8 },
        wrong: 'Price breaks to a fresh extreme.',
        show: '',
        osc: 'm=MFI',
        marks: [20, 80],
    },
    {
        name: 'OBV Leads Price',
        cat: 'Money Flow',
        tf: 30,
        ses: 'full',
        idea: 'Buy when on-balance volume breaks to a new high before price does.',
        about: 'On-balance volume adds volume on up candles and subtracts it on down candles. If it reaches a 50-candle high while price is still below its own, buyers may be collecting before the breakout.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks'],
        p: { look: [50, 'Compare over, candles', 20, 150], trend: [50, 'Trend EMA', 20, 200] },
        code: `
            flow = ta.obv
            flowHi = ta.highest(flow, look)
            flowLo = ta.lowest(flow, look)
            hh = ta.highest(high, look)
            ll = ta.lowest(low, look)
            eTrend = ta.ema(close, trend)
            newHigh = flow >= flowHi
            newLow = flow <= flowLo
            long = newHigh and not newHigh[1] and high < hh[1] and close > eTrend
            short = newLow and not newLow[1] and low > ll[1] and close < eTrend`,
        rules: ['On-balance volume makes a new {look}-candle {high|low}', 'Price has not made one yet', 'Price is {above|below} EMA {trend}'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        wrong: 'On-balance volume gives back its breakout.',
        show: 'hh=Price high; ll=Price low; eTrend=Trend EMA',
        osc: 'flow=On-balance volume',
    },
];

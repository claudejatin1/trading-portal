import type { Draft } from '../core/types';

/** Moving averages, trend strength and channels. */
export const TREND: Draft[] = [
    {
        name: 'EMA VWAP Intraday',
        cat: 'EMA Crossover',
        tf: 5,
        ses: [555, 930],
        by: 930,
        idea: 'Take the 9/21 EMA cross only when price agrees with VWAP.',
        about: 'A fast average crossing a slow one shows momentum turning. VWAP shows whether buyers or sellers are ahead today. Trading only when both agree removes many false crosses.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { fast: [9, 'Fast EMA', 3, 60], slow: [21, 'Slow EMA', 8, 200] },
        code: `
            emaFast = ta.ema(close, fast)
            emaSlow = ta.ema(close, slow)
            crossUp = ta.crossover(emaFast, emaSlow)
            crossDn = ta.crossunder(emaFast, emaSlow)
            long = crossUp and close > vwap
            short = crossDn and close < vwap`,
        rules: ['EMA {fast} crosses {above|below} EMA {slow}', 'The candle closes {above|below} VWAP'],
        stop: { type: 'atr', x: 1.5 },
        target: { type: 'rr', x: 2 },
        wrong: 'The averages cross back the other way.',
        show: 'emaFast=EMA fast; emaSlow=EMA slow; vwap=VWAP',
    },
    {
        name: 'Triple EMA Fan-Out',
        cat: 'EMA Crossover',
        tf: 15,
        ses: 'full',
        idea: 'Join a trend at the moment three EMAs line up and start spreading apart.',
        about: 'When the 8, 21 and 55 EMAs stack in order and the gap between them widens, a trend is gaining speed. The trade stays open until the two fastest averages cross back.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { fast: [8, 'Fast EMA', 3, 30], mid: [21, 'Middle EMA', 10, 60], slow: [55, 'Slow EMA', 30, 200], grow: [3, 'Candles of widening', 1, 10] },
        code: `
            e1 = ta.ema(close, fast)
            e2 = ta.ema(close, mid)
            e3 = ta.ema(close, slow)
            fanGrowing = ta.rising(math.abs(e1 - e3), grow)
            stackUp = e1 > e2 and e2 > e3 and fanGrowing
            stackDn = e1 < e2 and e2 < e3 and fanGrowing
            long = stackUp and not stackUp[1]
            short = stackDn and not stackDn[1]
            exitLong = ta.crossunder(e1, e2)
            exitShort = ta.crossover(e1, e2)`,
        rules: ['EMA {fast} is {above|below} EMA {mid}, and EMA {mid} is {above|below} EMA {slow}', 'The gap between the fastest and slowest EMA has grown for {grow} candles in a row', 'This is the first candle where all of that is true'],
        exit: 'EMA {fast} crosses back {below|above} EMA {mid}',
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        trail: [3],
        wrong: 'The fan closes: the fast EMA crosses back through the middle one.',
        show: 'e1=EMA fast; e2=EMA middle; e3=EMA slow',
    },
    {
        name: 'EMA 50 Pullback in a 200 Trend',
        cat: 'Trend Pullback',
        tf: 60,
        ses: 'full',
        idea: 'Buy the dip to the 50 EMA while the long-term trend is still up.',
        about: 'Strong trends often return to the 50 EMA before continuing. The 200 EMA confirms the bigger trend, and the entry waits for a candle that touches the 50 EMA and closes back on the right side.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { mid: [50, 'Pullback EMA', 20, 100], slow: [200, 'Trend EMA', 100, 400], slope: [5, 'Slope check, candles', 2, 20] },
        code: `
            eMid = ta.ema(close, mid)
            eSlow = ta.ema(close, slow)
            trendUp = eMid > eSlow and eMid > eMid[slope]
            trendDn = eMid < eSlow and eMid < eMid[slope]
            long = trendUp and low <= eMid and close > eMid and close > open
            short = trendDn and high >= eMid and close < eMid and close < open
            stopLong = low
            stopShort = high`,
        rules: ['EMA {mid} is {above|below} EMA {slow} and has {risen|fallen} over the last {slope} candles', 'The candle touches EMA {mid}', 'It closes back {above|below} EMA {mid} as a {green|red} candle'],
        stop: { type: 'level', x: 0.5, what: 'the {low|high} of the pullback candle' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price closes through the 50 EMA and keeps going.',
        show: 'eMid=EMA pullback; eSlow=EMA trend',
    },
    {
        name: 'SMA 20/50 Cross with Slope Check',
        cat: 'SMA Crossover',
        tf: 30,
        ses: 'full',
        idea: 'Trade a simple-average cross only when the slow average already points the same way.',
        about: 'Plain crosses fail most often in sideways markets, where the slow average is flat. Asking the 50 SMA to be sloping in the trade direction filters those out.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { fast: [20, 'Fast SMA', 5, 60], slow: [50, 'Slow SMA', 20, 200], slope: [10, 'Slope check, candles', 3, 30] },
        code: `
            sFast = ta.sma(close, fast)
            sSlow = ta.sma(close, slow)
            crossUp = ta.crossover(sFast, sSlow)
            crossDn = ta.crossunder(sFast, sSlow)
            long = crossUp and sSlow > sSlow[slope]
            short = crossDn and sSlow < sSlow[slope]`,
        rules: ['SMA {fast} crosses {above|below} SMA {slow}', 'SMA {slow} is {higher|lower} than it was {slope} candles ago'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2.5 },
        wrong: 'The slow average flattens and the averages cross back.',
        show: 'sFast=SMA fast; sSlow=SMA slow',
    },
    {
        name: 'SMA 200 Three-Close Switch',
        cat: 'SMA Crossover',
        tf: 120,
        ses: 'full',
        idea: 'Follow the side of the 200 SMA, but only after three closes confirm it.',
        about: 'A single close across the 200 SMA is often noise. Waiting for three closes in a row on the new side avoids most whipsaws. The trade is held until three closes confirm the other side.',
        good: ['up', 'down', 'loVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [200, 'SMA length', 50, 400], confirm: [3, 'Closes to confirm', 1, 8] },
        code: `
            base = ta.sma(close, len)
            upCount = math.sum(close > base ? 1 : 0, confirm)
            dnCount = math.sum(close < base ? 1 : 0, confirm)
            long = upCount == confirm and upCount[1] < confirm
            short = dnCount == confirm and dnCount[1] < confirm`,
        rules: ['{confirm} candles in a row close {above|below} SMA {len}', 'This is the first candle that completes the count'],
        stop: { type: 'atr', x: 3 },
        target: { type: 'none' },
        wrong: 'Price settles back on the other side of the 200 SMA.',
        show: 'base=SMA',
    },
    {
        name: 'Supertrend Flip with ADX Floor',
        cat: 'Supertrend',
        tf: 10,
        ses: 'full',
        idea: 'Trade Supertrend flips only when ADX says there is a trend to follow.',
        about: 'Supertrend flips back and forth in quiet markets. ADX measures trend strength without direction, so asking for a minimum reading skips flips that have nothing behind them.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { factor: [3, 'Supertrend factor', 1, 6, 0.5], stLen: [10, 'Supertrend ATR', 5, 50], adxMin: [20, 'Minimum ADX', 10, 40] },
        code: `
            [st, dir] = ta.supertrend(factor, stLen)
            [diUp, diDn, adx] = ta.dmi(14, 14)
            long = dir < 0 and dir[1] > 0 and adx > adxMin
            short = dir > 0 and dir[1] < 0 and adx > adxMin
            exitLong = dir > 0
            exitShort = dir < 0
            stopLong = st
            stopShort = st`,
        rules: ['Supertrend ({factor}, {stLen}) flips {up|down}', 'ADX is above {adxMin}'],
        exit: 'Supertrend flips {down|up}',
        stop: { type: 'level', x: 0.2, what: 'the Supertrend line' },
        target: { type: 'none' },
        wrong: 'Supertrend flips back.',
        show: 'st=Supertrend',
        osc: 'adx=ADX',
        marks: [20],
    },
    {
        name: 'Dual Supertrend Agreement',
        cat: 'Supertrend',
        tf: 5,
        ses: 'day',
        idea: 'Take a fast 5-minute Supertrend flip only when the 15-minute Supertrend already agrees.',
        about: 'The fast line gives an early entry. The slower line on the larger timeframe keeps you on the side of the main move. Only the last closed 15-minute candle is used.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { factor: [2, 'Fast factor', 1, 5, 0.5], stLen: [10, 'Fast ATR', 5, 30], trendTf: ['tf', 15, 'Trend timeframe'], bigFactor: [3, 'Trend factor', 1, 6, 0.5] },
        code: `
            [st, dir] = ta.supertrend(factor, stLen)
            bigDir = htf(trendTf, f_stDir(bigFactor, 10))
            long = dir < 0 and dir[1] > 0 and bigDir < 0
            short = dir > 0 and dir[1] < 0 and bigDir > 0`,
        rules: ['On the {trendTf} chart, Supertrend ({bigFactor}, 10) points {up|down}', 'On this chart, Supertrend ({factor}, {stLen}) flips {up|down}'],
        stop: { type: 'atr', x: 1.5 },
        target: { type: 'rr', x: 2 },
        wrong: 'The larger timeframe turns against the trade.',
        show: 'st=Supertrend',
    },
    {
        name: 'DI Cross with Rising ADX',
        cat: 'ADX Trend Following',
        tf: 30,
        ses: 'full',
        idea: 'Enter when buying pressure overtakes selling pressure while trend strength is building.',
        about: '+DI and −DI measure upward and downward pressure. Their cross shows control changing hands. ADX usually dips at the cross itself, so the strategy waits a few candles for it to climb again.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { len: [14, 'DI length', 7, 30], adxMin: [18, 'Minimum ADX', 10, 35], wait: [10, 'ADX must rise within, candles', 2, 30] },
        code: `
            [diUp, diDn, adx] = ta.dmi(len, len)
            crossUp = ta.crossover(diUp, diDn)
            crossDn = ta.crossunder(diUp, diDn)
            sinceUp = ta.barssince(crossUp)
            sinceDn = ta.barssince(crossDn)
            building = adx > adxMin and adx > adx[1]
            upNow = diUp > diDn and sinceUp <= wait and building
            dnNow = diDn > diUp and sinceDn <= wait and building
            long = upNow and not upNow[1]
            short = dnNow and not dnNow[1]
            exitLong = crossDn
            exitShort = crossUp`,
        rules: ['{+DI crossed above −DI|−DI crossed above +DI} within the last {wait} candles and is still on top', 'ADX is above {adxMin} and higher than on the last candle'],
        exit: 'The DI lines cross back',
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 3 },
        wrong: 'The DI lines cross back.',
        show: '',
        osc: 'diUp=+DI; diDn=−DI; adx=ADX',
        marks: [18],
    },
    {
        name: 'ADX Wake-Up Breakout',
        cat: 'ADX Trend Following',
        tf: 60,
        ses: 'full',
        idea: 'Catch the first breakout after ADX has been asleep.',
        about: 'A very low ADX means the market has gone quiet. When price then breaks its 20-candle range and ADX starts to rise, a new trend may be starting while few people are in it.',
        good: ['up', 'down', 'loVol', 'volUp'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { quiet: [15, 'Quiet ADX level', 8, 22], look: [15, 'Quiet within, candles', 5, 40], brk: [20, 'Breakout length', 10, 60] },
        code: `
            [diUp, diDn, adx] = ta.dmi(14, 14)
            lowAdx = ta.lowest(adx, look)
            hh = ta.highest(high, brk)
            ll = ta.lowest(low, brk)
            waking = lowAdx < quiet and adx > adx[1]
            long = waking and close > hh[1]
            short = waking and close < ll[1]`,
        rules: ['ADX was below {quiet} at some point in the last {look} candles', 'ADX is now rising', 'The candle closes {above the highest high|below the lowest low} of the last {brk} candles'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        trail: [3],
        wrong: 'Price falls back inside the old range and ADX turns down.',
        show: 'hh=Range high; ll=Range low',
        osc: 'adx=ADX',
        marks: [15],
    },
    {
        name: 'Turtle 20/10 Channel',
        cat: 'Donchian Channel',
        tf: 240,
        ses: 'full',
        idea: 'Buy a 20-candle high, sell a 20-candle low, and leave on the opposite 10-candle extreme.',
        about: 'The classic Turtle rules. Most breakouts fail with a small loss, and a few long trends pay for all of them. The shorter exit channel gives a trend room to run.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { len: [20, 'Entry channel', 10, 100], out: [10, 'Exit channel', 5, 50] },
        code: `
            hh = ta.highest(high, len)[1]
            ll = ta.lowest(low, len)[1]
            exitLo = ta.lowest(low, out)[1]
            exitHi = ta.highest(high, out)[1]
            long = close > hh and not (close[1] > hh[1])
            short = close < ll and not (close[1] < ll[1])
            exitLong = close < exitLo
            exitShort = close > exitHi`,
        rules: ['The candle closes {above the highest high|below the lowest low} of the previous {len} candles', 'The candle before it had not'],
        exit: 'The candle closes {below the lowest low|above the highest high} of the previous {out} candles',
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        atr: 20,
        wrong: 'Price reaches the opposite 10-candle extreme.',
        show: 'hh=Entry high; ll=Entry low; exitLo=Exit low; exitHi=Exit high',
    },
    {
        name: 'Keltner Channel Walk',
        cat: 'Keltner Channel',
        tf: 30,
        ses: 'full',
        idea: 'When price closes outside the Keltner Channel twice in a row, ride it.',
        about: 'One close outside the channel can be a spike. Two in a row show price is walking along the band, which happens in the strongest trends. The middle line is the exit.',
        good: ['up', 'down', 'hiVol', 'volUp'],
        on: ['crypto', 'index', 'commodity'],
        p: { len: [20, 'Channel length', 10, 60], mult: [2, 'Channel width', 1, 4, 0.25] },
        code: `
            [kMid, kUp, kLo] = ta.kc(close, len, mult)
            over = close > kUp
            under = close < kLo
            long = over and over[1] and not over[2]
            short = under and under[1] and not under[2]
            exitLong = close < kMid
            exitShort = close > kMid`,
        rules: ['Two candles in a row close {above the upper|below the lower} Keltner band ({len}, {mult})', 'The candle before them did not'],
        exit: 'The candle closes back {below|above} the middle line',
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        wrong: 'Price closes back through the middle of the channel.',
        show: 'kUp=Upper band; kMid=Middle; kLo=Lower band',
    },
    {
        name: 'Kumo Breakout',
        cat: 'Ichimoku Cloud',
        tf: 60,
        ses: 'full',
        idea: 'Trade the close that leaves the Ichimoku cloud when the other lines agree.',
        about: 'The cloud marks past support and resistance. A close outside it, with the conversion line on the right side of the base line and price beyond where it was 26 candles ago, is the full Ichimoku signal.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'currency'],
        p: { conv: [9, 'Conversion line', 5, 20], base: [26, 'Base line', 15, 60], span: [52, 'Cloud length', 30, 120] },
        code: `
            tenkan = (ta.highest(high, conv) + ta.lowest(low, conv)) / 2
            kijun = (ta.highest(high, base) + ta.lowest(low, base)) / 2
            spanA = ((tenkan + kijun) / 2)[base]
            spanB = ((ta.highest(high, span) + ta.lowest(low, span)) / 2)[base]
            cloudTop = math.max(spanA, spanB)
            cloudBot = math.min(spanA, spanB)
            long = close > cloudTop and close[1] <= cloudTop[1] and tenkan > kijun and close > high[base]
            short = close < cloudBot and close[1] >= cloudBot[1] and tenkan < kijun and close < low[base]
            exitLong = close < kijun
            exitShort = close > kijun`,
        rules: ['The candle closes {above|below} the cloud and the one before had not', 'The conversion line is {above|below} the base line', 'Price is {above the high|below the low} of {base} candles ago'],
        exit: 'The candle closes {below|above} the base line',
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 3 },
        wrong: 'Price closes back inside the cloud.',
        show: 'spanA=Cloud A; spanB=Cloud B; kijun=Base line; tenkan=Conversion line',
    },
    {
        name: 'Kijun Bounce',
        cat: 'Ichimoku Cloud',
        tf: 240,
        ses: 'full',
        idea: 'In a trend above the cloud, buy the first touch of the base line that holds.',
        about: 'The base line is the middle of the last 26 candles, so a pullback to it is a fair price inside a trend. The entry needs the cloud and both lines to agree before the touch.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { conv: [9, 'Conversion line', 5, 20], base: [26, 'Base line', 15, 60], span: [52, 'Cloud length', 30, 120] },
        code: `
            tenkan = (ta.highest(high, conv) + ta.lowest(low, conv)) / 2
            kijun = (ta.highest(high, base) + ta.lowest(low, base)) / 2
            spanA = ((tenkan + kijun) / 2)[base]
            spanB = ((ta.highest(high, span) + ta.lowest(low, span)) / 2)[base]
            cloudTop = math.max(spanA, spanB)
            cloudBot = math.min(spanA, spanB)
            long = close > cloudTop and tenkan > kijun and low <= kijun and close > kijun and low[1] > kijun[1]
            short = close < cloudBot and tenkan < kijun and high >= kijun and close < kijun and high[1] < kijun[1]`,
        rules: ['Price is {above|below} the cloud and the conversion line is {above|below} the base line', 'The candle touches the base line for the first time since moving away', 'It closes back {above|below} the base line'],
        stop: { type: 'atr', x: 1.5 },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price closes through the base line.',
        show: 'spanA=Cloud A; spanB=Cloud B; kijun=Base line; tenkan=Conversion line',
    },
    {
        name: 'Parabolic SAR Flip',
        cat: 'Parabolic SAR',
        tf: 10,
        ses: 'full',
        idea: 'Trade SAR flips in the direction of the 100 EMA and let SAR trail the exit.',
        about: 'Parabolic SAR speeds up as a move ages, so it locks in profit quickly. On its own it flips too often, so the 100 EMA decides which flips to take.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { accel: [0.02, 'SAR step', 0.01, 0.05, 0.005], top: [0.2, 'SAR maximum', 0.1, 0.4, 0.05], trend: [100, 'Trend EMA', 30, 300] },
        code: `
            psar = ta.sar(accel, accel, top)
            eTrend = ta.ema(close, trend)
            long = close > psar and close[1] <= psar[1] and close > eTrend
            short = close < psar and close[1] >= psar[1] and close < eTrend
            exitLong = close < psar
            exitShort = close > psar
            stopLong = psar
            stopShort = psar`,
        rules: ['Parabolic SAR flips to {below|above} price', 'The candle closes {above|below} EMA {trend}'],
        exit: 'SAR flips to the other side of price',
        stop: { type: 'level', x: 0.25, what: 'the SAR dot' },
        target: { type: 'none' },
        wrong: 'SAR flips back.',
        show: 'psar=SAR; eTrend=Trend EMA',
    },
    {
        name: 'Heikin-Ashi Trend Ride',
        cat: 'Heikin Ashi',
        tf: 15,
        ses: 'full',
        idea: 'Enter after two strong Heikin-Ashi candles in a new colour, leave when the colour changes.',
        about: 'Heikin-Ashi candles average out noise. A candle with no wick against the move is a strong one. Two of them after a colour change is a clean sign that a trend has started.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { wick: [5, 'Largest wick against the move, % of candle', 0, 25], look: [6, 'Colour change within, candles', 3, 20] },
        code: `
            haOpen = f_haOpen()
            haClose = ohlc4
            haHigh = math.max(high, math.max(haOpen, haClose))
            haLow = math.min(low, math.min(haOpen, haClose))
            haRange = haHigh - haLow
            green = haClose > haOpen
            strongUp = green and (haOpen - haLow) <= haRange * wick / 100
            strongDn = not green and (haHigh - haOpen) <= haRange * wick / 100
            sinceRed = ta.barssince(not green)
            sinceGreen = ta.barssince(green)
            long = strongUp and strongUp[1] and not strongUp[2] and sinceRed <= look
            short = strongDn and strongDn[1] and not strongDn[2] and sinceGreen <= look
            exitLong = not green
            exitShort = green`,
        rules: ['Two {green|red} Heikin-Ashi candles in a row have almost no {lower|upper} wick', 'The last {red|green} candle was no more than {look} candles ago'],
        exit: 'A Heikin-Ashi candle turns {red|green}',
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        wrong: 'The candle colour changes.',
        show: 'haOpen=Heikin-Ashi open; haClose=Heikin-Ashi close',
    },
    {
        name: 'Aroon Trend Switch',
        cat: 'Aroon',
        tf: 240,
        ses: 'full',
        idea: 'Follow whichever came last: the 25-candle high or the 25-candle low.',
        about: 'Aroon counts how long ago the recent high and low were made. When the high becomes the more recent one, and it is fresh, the market has switched to making new highs.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [25, 'Aroon length', 10, 60], fresh: [70, 'Minimum Aroon', 50, 95] },
        code: `
            aroonUp = 100 * (ta.highestbars(high, len + 1) + len) / len
            aroonDn = 100 * (ta.lowestbars(low, len + 1) + len) / len
            crossUp = ta.crossover(aroonUp, aroonDn)
            crossDn = ta.crossunder(aroonUp, aroonDn)
            long = crossUp and aroonUp >= fresh
            short = crossDn and aroonDn >= fresh
            exitLong = crossDn
            exitShort = crossUp`,
        rules: ['Aroon {Up crosses above Aroon Down|Down crosses above Aroon Up}', 'The leading line is at {fresh} or higher'],
        exit: 'The Aroon lines cross back',
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        wrong: 'The Aroon lines cross back.',
        show: '',
        osc: 'aroonUp=Aroon Up; aroonDn=Aroon Down',
        marks: [70],
    },
    {
        name: 'Vortex Cross',
        cat: 'Vortex',
        tf: 120,
        ses: 'full',
        idea: 'Trade the vortex cross once the winning side is clearly stronger.',
        about: 'The vortex lines compare how far each high reaches from the last low, and each low from the last high. Asking the winning line to be clearly above 1 skips weak crosses.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { len: [14, 'Vortex length', 7, 40], min: [1.05, 'Minimum strength', 1, 1.3, 0.01] },
        code: `
            trSum = math.sum(ta.tr(true), len)
            vPlus = math.sum(math.abs(high - low[1]), len) / trSum
            vMinus = math.sum(math.abs(low - high[1]), len) / trSum
            upNow = vPlus > vMinus and vPlus >= min
            dnNow = vMinus > vPlus and vMinus >= min
            long = upNow and not upNow[1]
            short = dnNow and not dnNow[1]`,
        rules: ['The {positive|negative} vortex line is above the other one', 'It has just reached {min} or more'],
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        trail: [3],
        wrong: 'The opposite vortex line takes over.',
        show: '',
        osc: 'vPlus=Vortex +; vMinus=Vortex −',
        marks: [1],
    },
    {
        name: 'KAMA Adaptive Trend',
        cat: 'Adaptive Averages',
        tf: 240,
        ses: 'full',
        idea: 'Follow an average that speeds up in trends and stands still in chop.',
        about: "Kaufman's average measures how directly price is moving. In a sideways market it goes flat, so it gives no signal. A real slope only appears when price travels in one direction.",
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { len: [10, 'Efficiency length', 5, 40], slow: [30, 'Slowest speed', 15, 60], slope: [0.15, 'Minimum slope, × ATR', 0.02, 0.6, 0.01] },
        code: `
            kama = f_kama(close, len, 2, slow)
            step = kama - kama[1]
            up = step > atr * slope
            dn = step < -atr * slope
            long = up and not up[1] and close > kama
            short = dn and not dn[1] and close < kama
            exitLong = step < 0
            exitShort = step > 0`,
        rules: ['KAMA {rises|falls} by more than {slope} ATR in one candle', 'Price closes {above|below} KAMA'],
        exit: 'KAMA turns {down|up}',
        stop: { type: 'atr', x: 2.5 },
        target: { type: 'none' },
        wrong: 'The average turns the other way.',
        show: 'kama=KAMA',
    },
    {
        name: 'Hull Average Turn',
        cat: 'Adaptive Averages',
        tf: 3,
        ses: 'early',
        idea: 'Enter on the turn of the fast Hull average when the slow one already points that way.',
        about: 'The Hull average reacts faster than an EMA of the same length. Its turns are early entries, and a long Hull average keeps them on the side of the morning trend.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'commodity'],
        p: { fast: [21, 'Fast Hull', 9, 60], slow: [100, 'Slow Hull', 50, 250] },
        code: `
            hFast = ta.hma(close, fast)
            hSlow = ta.hma(close, slow)
            turnUp = hFast > hFast[1] and hFast[1] <= hFast[2]
            turnDn = hFast < hFast[1] and hFast[1] >= hFast[2]
            long = turnUp and hSlow > hSlow[3] and close > hSlow
            short = turnDn and hSlow < hSlow[3] and close < hSlow`,
        rules: ['The slow Hull average ({slow}) is {rising|falling} and price is {above|below} it', 'The fast Hull average ({fast}) turns {up|down}'],
        stop: { type: 'atr', x: 1.8 },
        target: { type: 'rr', x: 2 },
        wrong: 'The slow Hull average changes direction.',
        show: 'hFast=Fast Hull; hSlow=Slow Hull',
    },
    {
        name: 'Trendline Break',
        cat: 'Trendline Breakout',
        tf: 30,
        ses: 'full',
        idea: 'Draw a line through the last two falling highs and buy the close above it.',
        about: 'Two confirmed swing highs, the second lower than the first, define a falling trendline. A close above the line says sellers no longer cap the price. Mirrored for rising lows.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { swing: [5, 'Swing size', 3, 12], maxAge: [80, 'Oldest line, candles', 30, 200] },
        code: `
            ph = ta.pivothigh(high, swing, swing)
            pl = ta.pivotlow(low, swing, swing)
            isPh = not na(ph)
            isPl = not na(pl)
            h0 = ta.valuewhen(isPh, ph, 0)
            h1 = ta.valuewhen(isPh, ph, 1)
            hb0 = ta.valuewhen(isPh, bar_index - swing, 0)
            hb1 = ta.valuewhen(isPh, bar_index - swing, 1)
            l0 = ta.valuewhen(isPl, pl, 0)
            l1 = ta.valuewhen(isPl, pl, 1)
            lb0 = ta.valuewhen(isPl, bar_index - swing, 0)
            lb1 = ta.valuewhen(isPl, bar_index - swing, 1)
            fallLine = h0 + (h0 - h1) / (hb0 - hb1) * (bar_index - hb0)
            riseLine = l0 + (l0 - l1) / (lb0 - lb1) * (bar_index - lb0)
            low5 = ta.lowest(low, swing)
            high5 = ta.highest(high, swing)
            long = h0 < h1 and bar_index - hb1 <= maxAge and close > fallLine and close[1] <= fallLine[1]
            short = l0 > l1 and bar_index - lb1 <= maxAge and close < riseLine and close[1] >= riseLine[1]
            stopLong = low5
            stopShort = high5`,
        rules: ['The last two swing {highs are falling|lows are rising}, which gives a trendline', 'The line is no more than {maxAge} candles old', 'The candle closes {above|below} the line and the one before had not'],
        stop: { type: 'level', x: 0.3, what: 'the {lowest low|highest high} of the last {swing} candles' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price closes back behind the line.',
        show: 'fallLine=Falling line; riseLine=Rising line',
    },
    {
        name: 'Regression Channel Escape',
        cat: 'Trendline Breakout',
        tf: 60,
        ses: 'full',
        idea: 'Fit a straight line to the last 60 closes and trade the break out of a tidy sloping channel.',
        about: 'A regression line with a good fit means price has been drifting neatly in one direction. A close beyond two deviations on the other side of that drift is a statistical break in the trend.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { len: [60, 'Channel length', 30, 150], width: [2, 'Channel width', 1, 3, 0.25], fit: [0.4, 'Minimum fit (R²)', 0.1, 0.9, 0.05] },
        code: `
            mid = ta.linreg(close, len, 0)
            slopeNow = mid - ta.linreg(close, len, 1)
            corr = ta.correlation(close, bar_index, len)
            r2 = corr * corr
            dev = ta.stdev(close, len) * math.sqrt(1 - r2)
            chTop = mid + dev * width
            chBot = mid - dev * width
            long = slopeNow < 0 and r2[1] > fit and close > chTop and close[1] <= chTop[1]
            short = slopeNow > 0 and r2[1] > fit and close < chBot and close[1] >= chBot[1]
            stopLong = mid
            stopShort = mid`,
        rules: ['A straight line fits the last {len} closes well (R² above {fit}) and slopes {down|up}', 'The candle closes {above the top|below the bottom} of the channel, {width} deviations from the line'],
        stop: { type: 'level', x: 0.25, what: 'the middle of the channel' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price returns to the middle of the channel.',
        show: 'chTop=Channel top; mid=Middle; chBot=Channel bottom',
    },
];

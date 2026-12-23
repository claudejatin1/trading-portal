import type { Draft } from '../core/types';

/** Yesterday's levels, swing structure, liquidity, gaps and pivots. */
export const LEVELS: Draft[] = [
    {
        name: 'Previous Day High: Break and Hold',
        cat: 'Previous Day High Breakout',
        tf: 15,
        ses: 'full',
        idea: "Buy only after two closes above yesterday's high.",
        about: "Yesterday's high is watched by almost everyone. One close above it is often a trap. A second close on good volume shows buyers are accepting the higher price. Buys only.",
        good: ['up', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { volX: [1.1, 'Volume, × average', 0.5, 3, 0.1] },
        code: `
            pdh = htf("D", high)
            volAvg = ta.sma(volume, 20)
            above = close > pdh
            long = above and above[1] and not above[2] and volume > volAvg * volX
            stopLong = pdh`,
        rules: ["Two candles in a row close above yesterday's high", 'The candle before them did not', 'Volume is at least {volX}× its 20-candle average'],
        stop: { type: 'level', x: 0.75, what: "yesterday's high" },
        target: { type: 'rr', x: 2 },
        wrong: "Price closes back below yesterday's high.",
        show: "pdh=Yesterday's high",
    },
    {
        name: 'Previous Day High: Break, Retest, Go',
        cat: 'Previous Day High Breakout',
        tf: 5,
        ses: 'full',
        idea: "Miss the breakout on purpose and buy the first successful return to yesterday's high.",
        about: "After a breakout, price often comes back to test the level. If yesterday's high holds as a floor, the entry is closer to the stop than chasing the breakout would be. Buys only.",
        good: ['up'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { near: [0.25, 'Touch distance, × ATR', 0.05, 1, 0.05], waitMin: [3, 'Earliest retest, candles', 1, 12], waitMax: [40, 'Latest retest, candles', 10, 100] },
        code: `
            pdh = htf("D", high)
            broke = close > pdh and close[1] <= pdh
            since = ta.barssince(broke)
            touch = low <= pdh + atr * near and close > pdh and close > open
            long = touch and since >= waitMin and since <= waitMax
            stopLong = pdh`,
        rules: ["Price closed above yesterday's high {waitMin} to {waitMax} candles ago", 'The candle dips to within {near} ATR of that level', 'It closes above the level as a green candle'],
        stop: { type: 'level', x: 0.75, what: "yesterday's high" },
        target: { type: 'rr', x: 2 },
        opp: 'ignore',
        wrong: "Price closes below yesterday's high.",
        show: "pdh=Yesterday's high",
    },
    {
        name: 'Previous Day Low: Expansion Breakdown',
        cat: 'Previous Day Low Breakout',
        tf: 15,
        ses: 'full',
        idea: "Sell a wide, weak candle that breaks yesterday's low.",
        about: "A breakdown through yesterday's low works best when the breaking candle is large and closes near its own low, because trapped buyers have to sell. Sells only.",
        good: ['down', 'hiVol', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { wide: [1.3, 'Candle size, × ATR', 0.5, 3, 0.1], tail: [30, 'Close within lowest, %', 10, 50] },
        code: `
            pdl = htf("D", low)
            rng = high - low
            short = close < pdl and not (close[1] < pdl) and rng > atr * wide and close < low + rng * tail / 100
            stopShort = high`,
        rules: ["The candle closes below yesterday's low and the one before had not", 'Its range is larger than {wide} ATR', 'It closes in the lowest {tail}% of its range'],
        stop: { type: 'level', x: 0.1, what: 'the high of the breakdown candle' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price takes back the whole breakdown candle.',
        show: "pdl=Yesterday's low",
    },
    {
        name: 'Previous Day High: Rejection Wick',
        cat: 'Previous Day High Reversal',
        tf: 5,
        ses: 'full',
        idea: "Sell a candle that pokes above yesterday's high and closes back below with a long wick.",
        about: "Stops and breakout orders sit just above yesterday's high. A long upper wick there shows those orders were filled and the price was still pushed back down. Sells only.",
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { wick: [50, 'Upper wick, % of candle', 30, 80], size: [0.8, 'Candle size, × ATR', 0.3, 2, 0.1] },
        code: `
            pdh = htf("D", high)
            rng = high - low
            upperWick = high - math.max(open, close)
            short = high > pdh and close < pdh and upperWick >= rng * wick / 100 and rng > atr * size
            stopShort = high`,
        rules: ["The candle trades above yesterday's high but closes below it", 'Its upper wick is at least {wick}% of the candle', 'The candle is larger than {size} ATR'],
        stop: { type: 'level', x: 0.25, what: 'the top of the wick' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price trades above the wick.',
        show: "pdh=Yesterday's high",
    },
    {
        name: 'Previous Day Low: Failed Breakdown',
        cat: 'Previous Day Low Reversal',
        tf: 5,
        ses: 'full',
        idea: "Buy when price closes below yesterday's low for a short while and then closes back above.",
        about: "Sellers who joined the breakdown are now losing money, and their exits push price up. The target is the middle of yesterday's range. Buys only.",
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { most: [8, 'Most closes below', 2, 24] },
        code: `
            pdl = htf("D", low)
            pdh = htf("D", high)
            under = close < pdl
            count = math.sum(under ? 1 : 0, most)
            low5 = ta.lowest(low, most)
            long = under[1] and close > pdl and count < most and close > open
            stopLong = low5
            targetLong = (pdh + pdl) / 2`,
        rules: ["Price closed below yesterday's low, but fewer than {most} times", 'This candle closes back above it as a green candle'],
        stop: { type: 'level', x: 0.25, what: 'the lowest low of the last {most} candles' },
        target: { type: 'level', x: 1, what: "the middle of yesterday's range" },
        wrong: 'Price makes a new low.',
        show: "pdl=Yesterday's low",
    },
    {
        name: 'Twice-Tested Level Bounce',
        cat: 'Support and Resistance',
        tf: 30,
        ses: 'full',
        idea: 'Two swing lows at the same price make a floor. Buy the third touch that holds.',
        about: 'A level is only real once price has turned there more than once. The strategy finds two confirmed swing lows close together, then waits for another touch and a green close. Mirrored at the top.',
        good: ['side', 'loVol'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { swing: [5, 'Swing size', 3, 12], same: [0.6, 'Levels match within, × ATR', 0.1, 1.5, 0.1], near: [0.3, 'Touch distance, × ATR', 0, 1, 0.05] },
        code: `
            pl = ta.pivotlow(low, swing, swing)
            ph = ta.pivothigh(high, swing, swing)
            isPl = not na(pl)
            isPh = not na(ph)
            l0 = ta.valuewhen(isPl, pl, 0)
            l1 = ta.valuewhen(isPl, pl, 1)
            h0 = ta.valuewhen(isPh, ph, 0)
            h1 = ta.valuewhen(isPh, ph, 1)
            floorPx = (l0 + l1) / 2
            ceilPx = (h0 + h1) / 2
            long = math.abs(l0 - l1) < atr * same and low <= floorPx + atr * near and close > floorPx and close > open and close[1] > floorPx
            short = math.abs(h0 - h1) < atr * same and high >= ceilPx - atr * near and close < ceilPx and close < open and close[1] < ceilPx
            stopLong = floorPx
            stopShort = ceilPx`,
        rules: ['The last two swing {lows|highs} are within {same} ATR of each other, which marks a {floor|ceiling}', 'The candle comes within {near} ATR of that level', 'It closes {above|below} the level as a {green|red} candle'],
        stop: { type: 'level', x: 0.75, what: 'the {floor|ceiling}' },
        target: { type: 'rr', x: 2 },
        opp: 'ignore',
        wrong: 'Price closes through the level.',
        show: 'floorPx=Floor; ceilPx=Ceiling',
    },
    {
        name: 'Round-Number Rejection',
        cat: 'Support and Resistance',
        tf: 10,
        ses: 'full',
        idea: 'Fade a poke through a big round price that closes back on the side it came from.',
        about: 'People place orders at round prices like 90,000 or 25,000. Price often jumps through them to fill those orders and then returns. The step adapts to the price, so it works on any instrument.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { parts: [10, 'Round levels per power of ten', 5, 50, 5], body: [0.5, 'Least poke, × ATR', 0.1, 1.5, 0.1] },
        code: `
            unit = math.pow(10, math.floor(math.log10(close[1]))) / parts
            below = math.floor(close[1] / unit) * unit
            above = below + unit
            long = low < below - atr * body and close > below and close > open
            short = high > above + atr * body and close < above and close < open
            stopLong = low
            stopShort = high`,
        rules: ['The candle pokes at least {body} ATR {below|above} the nearest round price', 'It closes back {above|below} that price as a {green|red} candle'],
        stop: { type: 'level', x: 0.25, what: 'the end of the poke' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price closes beyond the round number.',
        show: 'above=Round price above; below=Round price below',
    },
    {
        name: 'Rally-Base-Rally Zone',
        cat: 'Supply and Demand Zones',
        tf: 30,
        ses: 'full',
        idea: 'A small pause followed by a burst leaves a demand zone. Buy the first return to it.',
        about: 'Large orders often fill in a quiet candle before price leaves quickly. The range of that quiet candle becomes the zone. Only the first return counts, because each visit uses up some of the waiting orders.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { small: [0.45, 'Base candle body, × ATR', 0.1, 1, 0.05], burst: [1.3, 'Burst candle body, × ATR', 0.8, 3, 0.1], life: [60, 'Zone life, candles', 10, 200] },
        code: `
            body = math.abs(close - open)
            quiet = body[1] < atr[1] * small
            burstUp = quiet and close - open > atr * burst
            burstDn = quiet and open - close > atr * burst
            dTop = ta.valuewhen(burstUp, high[1], 0)
            dBot = ta.valuewhen(burstUp, math.min(low[1], low), 0)
            sBot = ta.valuewhen(burstDn, low[1], 0)
            sTop = ta.valuewhen(burstDn, math.max(high[1], high), 0)
            sinceUp = ta.barssince(burstUp)
            sinceDn = ta.barssince(burstDn)
            touchD = low <= dTop
            touchS = high >= sBot
            lastD = ta.barssince(touchD)
            lastS = ta.barssince(touchS)
            long = touchD and sinceUp >= 3 and sinceUp <= life and nz(lastD[1], 9999) >= sinceUp - 1 and close > dBot
            short = touchS and sinceDn >= 3 and sinceDn <= life and nz(lastS[1], 9999) >= sinceDn - 1 and close < sTop
            stopLong = dBot
            stopShort = sTop`,
        rules: ['A quiet candle (body under {small} ATR) is followed by a {green|red} burst of more than {burst} ATR', 'The quiet candle becomes the zone', 'Price returns to the zone for the first time, within {life} candles', 'The candle does not close through the zone'],
        stop: { type: 'level', x: 0.3, what: 'the far side of the zone' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price closes through the zone.',
        show: 'dTop=Demand top; dBot=Demand bottom; sTop=Supply top; sBot=Supply bottom',
    },
    {
        name: 'Change of Character with Displacement',
        cat: 'Smart Money Concepts',
        tf: 15,
        ses: 'full',
        idea: 'In a downtrend of lower highs and lows, buy the strong close above the last lower high.',
        about: 'A change of character (CHoCH) is the first break against the existing structure. Asking for a large candle, called displacement, separates a real shift from a slow drift.',
        good: ['up', 'down', 'hiVol', 'volUp'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { swing: [5, 'Swing size', 3, 12], push: [1, 'Break candle body, × ATR', 0.4, 2.5, 0.1] },
        code: `
            ph = ta.pivothigh(high, swing, swing)
            pl = ta.pivotlow(low, swing, swing)
            isPh = not na(ph)
            isPl = not na(pl)
            h0 = ta.valuewhen(isPh, ph, 0)
            h1 = ta.valuewhen(isPh, ph, 1)
            l0 = ta.valuewhen(isPl, pl, 0)
            l1 = ta.valuewhen(isPl, pl, 1)
            downStruct = h0 < h1 and l0 < l1
            upStruct = h0 > h1 and l0 > l1
            low5 = ta.lowest(low, 5)
            high5 = ta.highest(high, 5)
            long = downStruct and close > h0 and close[1] <= h0 and close - open > atr * push
            short = upStruct and close < l0 and close[1] >= l0 and open - close > atr * push
            stopLong = low5
            stopShort = high5`,
        rules: ['The last swings form a {downtrend: lower highs and lower lows|uptrend: higher highs and higher lows}', 'The candle closes {above the last swing high|below the last swing low}', 'Its body is larger than {push} ATR'],
        stop: { type: 'level', x: 0.3, what: 'the {lowest low|highest high} of the last 5 candles' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price falls back through the candle that made the break.',
        show: 'h0=Last swing high; l0=Last swing low',
    },
    {
        name: 'Discount Zone with 4-Hour Bias',
        cat: 'Smart Money Concepts',
        tf: 15,
        ses: 'full',
        idea: 'When the 4-hour trend is up, buy only in the cheaper half of the current range.',
        about: 'The recent range is split in half: the lower part is the discount, the upper part the premium. The larger timeframe sets the direction, and a strong candle in the right half is the trigger. The target is the other end of the range.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { look: [60, 'Range length', 20, 150], trendTf: ['tf', 240, 'Trend timeframe'], trend: [50, 'Trend EMA', 20, 100], part: [40, 'Discount part, % of range', 20, 50] },
        code: `
            bias = htf(trendTf, close - ta.ema(close, trend))
            rTop = ta.highest(high, look)
            rBot = ta.lowest(low, look)
            place = (close - rBot) / (rTop - rBot) * 100
            low5 = ta.lowest(low, 5)
            high5 = ta.highest(high, 5)
            long = bias > 0 and place[1] < part and close > open and close > high[1]
            short = bias < 0 and place[1] > 100 - part and close < open and close < low[1]
            stopLong = low5
            stopShort = high5
            targetLong = rTop
            targetShort = rBot`,
        rules: ['On the {trendTf} chart, price is {above|below} EMA {trend}', 'Price is in the {lowest|highest} {part}% of its {look}-candle range', 'A {green|red} candle closes {above the previous high|below the previous low}'],
        stop: { type: 'level', x: 0.3, what: 'the {lowest low|highest high} of the last 5 candles' },
        target: { type: 'level', x: 1, what: 'the {top|bottom} of the range' },
        wrong: 'The range breaks on the wrong side.',
        show: 'rTop=Range top; rBot=Range bottom',
    },
    {
        name: 'Equal Lows Liquidity Grab',
        cat: 'Liquidity Sweeps',
        tf: 3,
        ses: 'full',
        idea: 'Two equal lows collect stop orders below them. Buy when price takes those stops and closes back above.',
        about: 'Traders place stops just under a double low. A quick wick through both lows followed by a close above them shows the stops were used to fill larger buyers. Mirrored at equal highs.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { swing: [4, 'Swing size', 2, 10], same: [0.4, 'Lows match within, × ATR', 0.05, 1, 0.05] },
        code: `
            pl = ta.pivotlow(low, swing, swing)
            ph = ta.pivothigh(high, swing, swing)
            isPl = not na(pl)
            isPh = not na(ph)
            l0 = ta.valuewhen(isPl, pl, 0)
            l1 = ta.valuewhen(isPl, pl, 1)
            h0 = ta.valuewhen(isPh, ph, 0)
            h1 = ta.valuewhen(isPh, ph, 1)
            poolLo = math.min(l0, l1)
            poolHi = math.max(h0, h1)
            long = math.abs(l0 - l1) < atr * same and low < poolLo and close > poolLo and low[1] >= poolLo
            short = math.abs(h0 - h1) < atr * same and high > poolHi and close < poolHi and high[1] <= poolHi
            stopLong = low
            stopShort = high`,
        rules: ['The last two swing {lows|highs} are within {same} ATR of each other', 'The candle trades {below|above} both of them', 'It closes back {above|below} them'],
        stop: { type: 'level', x: 0.3, what: 'the end of the wick' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price trades beyond the wick.',
        show: 'poolLo=Stops below; poolHi=Stops above',
    },
    {
        name: 'Pre-Open Range Stop Hunt',
        cat: 'Liquidity Sweeps',
        tf: 5,
        ses: 'early',
        idea: 'Mark the quiet 05:30 to 09:00 range, then trade the false break that comes after 9 AM.',
        about: 'The early-morning range on a 24-hour market is thin. When India and Asia become active, price often runs one side of it to collect stops and then reverses toward the other side. Needs a market that trades before 9 AM.',
        good: ['side', 'hiVol'],
        on: ['crypto'],
        p: { rFrom: ['clock', 330, 'Range starts'], rTo: ['clock', 540, 'Range ends'] },
        code: `
            rTop = f_winHigh(rFrom, rTo)
            rBot = f_winLow(rFrom, rTo)
            long = low < rBot and close > rBot and close > open
            short = high > rTop and close < rTop and close < open
            stopLong = low
            stopShort = high
            targetLong = rTop
            targetShort = rBot`,
        rules: ['The high and low between {rFrom} and {rTo} IST are marked', 'The candle trades {below the range low|above the range high}', 'It closes back inside as a {green|red} candle'],
        stop: { type: 'level', x: 0.4, what: 'the end of the wick' },
        target: { type: 'level', x: 1, what: 'the other side of the range' },
        wrong: 'Price closes outside the range.',
        show: 'rTop=Range high; rBot=Range low',
    },
    {
        name: 'Turtle Soup',
        cat: 'Liquidity Sweeps',
        tf: 60,
        ses: 'full',
        idea: 'Fade a new 20-candle low that fails immediately.',
        about: "Linda Raschke's answer to the Turtle breakout. If the old low was made at least a few candles ago and price breaks it only to close back above, breakout sellers are trapped.",
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { len: [20, 'Range length', 10, 60], age: [4, 'Old extreme at least, candles', 2, 15] },
        code: `
            ll = ta.lowest(low, len)
            hh = ta.highest(high, len)
            llAge = ta.lowestbars(low, len)
            hhAge = ta.highestbars(high, len)
            long = low < ll[1] and close > ll[1] and llAge[1] <= -age
            short = high > hh[1] and close < hh[1] and hhAge[1] <= -age
            stopLong = low
            stopShort = high`,
        rules: ['The candle trades {below the previous {len}-candle low|above the previous {len}-candle high}', 'That old extreme was at least {age} candles old', 'The candle closes back inside the range'],
        stop: { type: 'level', x: 0.3, what: 'the new extreme' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price makes another new extreme.',
        show: 'hh=Range high; ll=Range low',
    },
    {
        name: 'Fair Value Gap Midpoint Fill',
        cat: 'Fair Value Gaps',
        tf: 5,
        ses: 'full',
        idea: 'A fast candle leaves a gap between its neighbours. Buy when price returns to the middle of it.',
        about: 'A bullish fair value gap is the empty space between one candle’s high and the low two candles later. Price often comes back to fill half of it before the move continues.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { push: [1, 'Fast candle body, × ATR', 0.4, 2.5, 0.1], life: [30, 'Gap life, candles', 5, 100], trend: [50, 'Trend EMA', 20, 200] },
        code: `
            eTrend = ta.ema(close, trend)
            gapUp = low > high[2] and close[1] - open[1] > atr[1] * push
            gapDn = high < low[2] and open[1] - close[1] > atr[1] * push
            upTop = ta.valuewhen(gapUp, low, 0)
            upBot = ta.valuewhen(gapUp, high[2], 0)
            dnBot = ta.valuewhen(gapDn, high, 0)
            dnTop = ta.valuewhen(gapDn, low[2], 0)
            upMid = (upTop + upBot) / 2
            dnMid = (dnTop + dnBot) / 2
            sinceUp = ta.barssince(gapUp)
            sinceDn = ta.barssince(gapDn)
            long = sinceUp >= 1 and sinceUp <= life and low <= upMid and close > upMid and low[1] > upMid[1] and close > eTrend
            short = sinceDn >= 1 and sinceDn <= life and high >= dnMid and close < dnMid and high[1] < dnMid[1] and close < eTrend
            stopLong = upBot
            stopShort = dnTop`,
        rules: ['A {green|red} candle with a body over {push} ATR leaves a gap between the candles around it', 'Within {life} candles, price touches the middle of the gap for the first time', 'The candle closes back {above|below} the middle', 'Price is {above|below} EMA {trend}'],
        stop: { type: 'level', x: 0.4, what: 'the far side of the gap' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price fills the whole gap and closes through it.',
        show: 'upMid=Bullish gap middle; dnMid=Bearish gap middle; eTrend=Trend EMA',
    },
    {
        name: 'Inverse Fair Value Gap',
        cat: 'Fair Value Gaps',
        tf: 15,
        ses: 'full',
        idea: 'When price closes right through a bearish gap, the gap has failed. Trade the other way.',
        about: 'A fair value gap should hold when price returns to it. If a strong candle closes beyond its far edge instead, the sellers who made it have lost control and the level often flips.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { push: [0.8, 'Fast candle body, × ATR', 0.4, 2.5, 0.1], life: [20, 'Gap life, candles', 5, 80], body: [0.5, 'Break candle body, × ATR', 0.2, 2, 0.1] },
        code: `
            gapUp = low > high[2] and close[1] - open[1] > atr[1] * push
            gapDn = high < low[2] and open[1] - close[1] > atr[1] * push
            upBot = ta.valuewhen(gapUp, high[2], 0)
            upTop = ta.valuewhen(gapUp, low, 0)
            dnTop = ta.valuewhen(gapDn, low[2], 0)
            dnBot = ta.valuewhen(gapDn, high, 0)
            sinceUp = ta.barssince(gapUp)
            sinceDn = ta.barssince(gapDn)
            long = sinceDn >= 1 and sinceDn <= life and close > dnTop and close[1] <= dnTop and close - open > atr * body
            short = sinceUp >= 1 and sinceUp <= life and close < upBot and close[1] >= upBot and open - close > atr * body
            stopLong = dnBot
            stopShort = upTop`,
        rules: ['A {bearish|bullish} fair value gap formed within the last {life} candles', 'The candle closes {above the top|below the bottom} of that gap', 'Its body is larger than {body} ATR'],
        stop: { type: 'level', x: 0.2, what: 'the other side of the gap' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price closes back inside the gap.',
        show: 'dnTop=Bearish gap top; upBot=Bullish gap bottom',
    },
    {
        name: 'Order Block Retest',
        cat: 'Order Blocks',
        tf: 15,
        ses: 'full',
        idea: 'Find the last red candle before a strong break upward and buy the return to it.',
        about: 'The last opposite candle before a break of structure is called an order block, because larger traders may have filled there. The strategy waits for price to come back and hold.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { brk: [20, 'Structure length', 10, 60], push: [1, 'Break candle body, × ATR', 0.4, 2.5, 0.1], life: [50, 'Block life, candles', 10, 150] },
        code: `
            red = close < open
            green = close > open
            hh = ta.highest(high, brk)
            ll = ta.lowest(low, brk)
            redTop = ta.valuewhen(red, high, 0)
            redBot = ta.valuewhen(red, low, 0)
            greenTop = ta.valuewhen(green, high, 0)
            greenBot = ta.valuewhen(green, low, 0)
            breakUp = close > hh[1] and close - open > atr * push
            breakDn = close < ll[1] and open - close > atr * push
            bullTop = ta.valuewhen(breakUp, redTop, 0)
            bullBot = ta.valuewhen(breakUp, redBot, 0)
            bearTop = ta.valuewhen(breakDn, greenTop, 0)
            bearBot = ta.valuewhen(breakDn, greenBot, 0)
            sinceUp = ta.barssince(breakUp)
            sinceDn = ta.barssince(breakDn)
            long = sinceUp >= 3 and sinceUp <= life and low <= bullTop and close > bullBot and green and low[1] > bullTop[1]
            short = sinceDn >= 3 and sinceDn <= life and high >= bearBot and close < bearTop and red and high[1] < bearBot[1]
            stopLong = bullBot
            stopShort = bearTop`,
        rules: ['A candle with a body over {push} ATR closes beyond the {brk}-candle {high|low}', 'The last {red|green} candle before it is the order block', 'Within {life} candles, price returns to the block and closes as a {green|red} candle'],
        stop: { type: 'level', x: 0.3, what: 'the far side of the order block' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price closes through the order block.',
        show: 'bullTop=Bullish block top; bullBot=Bullish block bottom; bearTop=Bearish block top; bearBot=Bearish block bottom',
    },
    {
        name: 'Breaker Block Reversal',
        cat: 'Order Blocks',
        tf: 30,
        ses: 'full',
        idea: 'Price takes the last high, then breaks the last low. Sell the return to that broken low.',
        about: 'First the buyers above the high are drawn in, then structure breaks the other way. The broken level turns into a ceiling called a breaker, and the first weak return to it is the entry.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { swing: [5, 'Swing size', 3, 12], arm: [20, 'Break within, candles', 5, 60], life: [30, 'Retest within, candles', 5, 100] },
        code: `
            ph = ta.pivothigh(high, swing, swing)
            pl = ta.pivotlow(low, swing, swing)
            isPh = not na(ph)
            isPl = not na(pl)
            h0 = ta.valuewhen(isPh, ph, 0)
            l0 = ta.valuewhen(isPl, pl, 0)
            tookHigh = high > h0
            tookLow = low < l0
            sinceHigh = ta.barssince(tookHigh)
            sinceLow = ta.barssince(tookLow)
            breakDn = close < l0 and close[1] >= l0[1] and sinceHigh <= arm
            breakUp = close > h0 and close[1] <= h0[1] and sinceLow <= arm
            lidPx = ta.valuewhen(breakDn, l0, 0)
            padPx = ta.valuewhen(breakUp, h0, 0)
            sinceDn = ta.barssince(breakDn)
            sinceUp = ta.barssince(breakUp)
            low5 = ta.lowest(low, 5)
            high5 = ta.highest(high, 5)
            long = sinceUp >= 2 and sinceUp <= life and low <= padPx and close > padPx and close > open
            short = sinceDn >= 2 and sinceDn <= life and high >= lidPx and close < lidPx and close < open
            stopLong = low5
            stopShort = high5`,
        rules: ['Price trades beyond the last swing {low|high}', 'Within {arm} candles it closes beyond the last swing {high|low} on the other side', 'Within {life} candles it returns to that broken level and closes {above|below} it as a {green|red} candle'],
        stop: { type: 'level', x: 0.4, what: 'the {lowest low|highest high} of the last 5 candles' },
        target: { type: 'rr', x: 2.5 },
        wrong: 'Price closes back through the broken level.',
        show: 'padPx=Bullish breaker; lidPx=Bearish breaker',
    },
    {
        name: 'Fibonacci Golden Pocket',
        cat: 'Fibonacci Retracement',
        tf: 60,
        ses: 'full',
        idea: 'After a strong leg, buy the 61.8% pullback and aim for the old high.',
        about: 'The leg is measured between the last confirmed swing low and swing high. A pullback of about 62% is deep enough for a good price but still keeps the trend alive. Beyond 78.6% the idea is wrong.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { swing: [8, 'Swing size', 4, 20], leg: [4, 'Least leg, × ATR', 2, 12, 0.5], fib: [61.8, 'Entry level, %', 38.2, 78, 0.1] },
        code: `
            ph = ta.pivothigh(high, swing, swing)
            pl = ta.pivotlow(low, swing, swing)
            isPh = not na(ph)
            isPl = not na(pl)
            h0 = ta.valuewhen(isPh, ph, 0)
            l0 = ta.valuewhen(isPl, pl, 0)
            hb = ta.valuewhen(isPh, bar_index - swing, 0)
            lb = ta.valuewhen(isPl, bar_index - swing, 0)
            leg0 = h0 - l0
            upLeg = hb > lb and leg0 > atr * leg
            dnLeg = lb > hb and leg0 > atr * leg
            buyAt = h0 - leg0 * fib / 100
            sellAt = l0 + leg0 * fib / 100
            long = upLeg and low <= buyAt and close > buyAt and close > open and close < h0
            short = dnLeg and high >= sellAt and close < sellAt and close < open and close > l0
            stopLong = h0 - leg0 * 0.786
            stopShort = l0 + leg0 * 0.786
            targetLong = h0
            targetShort = l0`,
        rules: ['The latest confirmed leg went {up|down} by more than {leg} ATR', 'Price pulls back to the {fib}% level of that leg', 'The candle closes back {above|below} it as a {green|red} candle'],
        stop: { type: 'level', x: 0.25, what: 'the 78.6% level' },
        target: { type: 'level', x: 1, what: 'the {high|low} of the leg' },
        opp: 'ignore',
        wrong: 'Price closes beyond the 78.6% level.',
        show: 'buyAt=Buy level; sellAt=Sell level; h0=Swing high; l0=Swing low',
    },
    {
        name: 'Break of Structure',
        cat: 'Market Structure Breakout',
        tf: 15,
        ses: 'full',
        idea: 'With higher highs and higher lows in place, buy the close above the last high.',
        about: 'Structure is read from confirmed swings only. When both the highs and lows are rising, a new close above the last swing high continues the pattern, and the last swing low is the natural stop.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity', 'currency'],
        p: { swing: [5, 'Swing size', 3, 15] },
        code: `
            ph = ta.pivothigh(high, swing, swing)
            pl = ta.pivotlow(low, swing, swing)
            isPh = not na(ph)
            isPl = not na(pl)
            h0 = ta.valuewhen(isPh, ph, 0)
            h1 = ta.valuewhen(isPh, ph, 1)
            l0 = ta.valuewhen(isPl, pl, 0)
            l1 = ta.valuewhen(isPl, pl, 1)
            long = h0 > h1 and l0 > l1 and close > h0 and close[1] <= h0[1]
            short = h0 < h1 and l0 < l1 and close < l0 and close[1] >= l0[1]
            stopLong = l0
            stopShort = h0`,
        rules: ['The last two swing highs and the last two swing lows are both {rising|falling}', 'The candle closes {above the last swing high|below the last swing low}'],
        stop: { type: 'level', x: 0.2, what: 'the last swing {low|high}' },
        target: { type: 'rr', x: 1.8 },
        wrong: 'The last swing on the other side breaks.',
        show: 'h0=Last swing high; l0=Last swing low',
    },
    {
        name: 'Floor Pivot R1/S1 Break',
        cat: 'Pivot Point Trading',
        tf: 15,
        ses: 'day',
        idea: 'A close beyond R1 or S1 often travels to R2 or S2.',
        about: "Floor pivots come from yesterday's high, low and close. Most days stay between S1 and R1, so a close outside that zone marks an unusual day with a clear next target.",
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { volX: [1, 'Volume, × average', 0.5, 3, 0.1] },
        code: `
            ph = htf("D", high)
            pl = htf("D", low)
            pc = htf("D", close)
            pp = (ph + pl + pc) / 3
            r1 = 2 * pp - pl
            s1 = 2 * pp - ph
            r2 = pp + ph - pl
            s2 = pp - ph + pl
            volAvg = ta.sma(volume, 20)
            busy = volume > volAvg * volX
            long = busy and close > r1 and not (close[1] > r1) and close < r2
            short = busy and close < s1 and not (close[1] < s1) and close > s2
            stopLong = (pp + r1) / 2
            stopShort = (pp + s1) / 2
            targetLong = r2
            targetShort = s2`,
        rules: ['The candle closes {above R1|below S1} and the one before had not', 'Volume is above {volX}× its 20-candle average', 'Price has not reached {R2|S2} yet'],
        stop: { type: 'level', x: 0.1, what: 'halfway between the pivot and {R1|S1}' },
        target: { type: 'level', x: 1, what: '{R2|S2}' },
        wrong: 'Price closes back inside R1 and S1.',
        show: 'r2=R2; r1=R1; pp=Pivot; s1=S1; s2=S2',
    },
    {
        name: 'Camarilla L3/H3 Fade',
        cat: 'Pivot Point Trading',
        tf: 5,
        ses: 'full',
        idea: "Buy at the inner Camarilla level and aim for yesterday's close.",
        about: 'Camarilla levels sit close to the previous close. On a normal day price bounces between L3 and H3, so those levels are faded. A move beyond L4 or H4 means the day is not normal.',
        good: ['side', 'loVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { inner: [0.275, 'Entry level (× range)', 0.1, 0.5, 0.005], outer: [0.55, 'Stop level (× range)', 0.3, 1, 0.01] },
        code: `
            ph = htf("D", high)
            pl = htf("D", low)
            pc = htf("D", close)
            size = ph - pl
            l3 = pc - size * inner
            h3 = pc + size * inner
            l4 = pc - size * outer
            h4 = pc + size * outer
            long = low <= l3 and close > l3 and close > open and close[1] > l4
            short = high >= h3 and close < h3 and close < open and close[1] < h4
            stopLong = l4
            stopShort = h4
            targetLong = pc
            targetShort = pc`,
        rules: ["{L3|H3} is yesterday's close {minus|plus} {inner}× yesterday's range", 'The candle touches {L3|H3} and closes back {above|below} it as a {green|red} candle', 'Price has not broken {L4|H4}'],
        stop: { type: 'level', x: 0.1, what: '{L4|H4}' },
        target: { type: 'level', x: 1, what: "yesterday's close" },
        opp: 'ignore',
        wrong: 'Price closes beyond L4 or H4.',
        show: 'h4=H4; h3=H3; pc=Yesterday close; l3=L3; l4=L4',
    },
    {
        name: 'Narrow CPR Trend Day',
        cat: 'Pivot Point Trading',
        tf: 5,
        ses: 'early',
        idea: 'A very narrow central pivot range often comes before a trend day. Trade the side price chooses.',
        about: "The central pivot range (CPR) is popular with Indian traders. It is narrow when yesterday closed near the middle of its range, so the market is balanced. The first push away with VWAP's support is taken.",
        good: ['up', 'down', 'loVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { narrow: [0.12, 'Widest CPR, × daily ATR', 0.02, 0.5, 0.01] },
        code: `
            ph = htf("D", high)
            pl = htf("D", low)
            pc = htf("D", close)
            dayAtr = htf("D", ta.atr(14))
            pp = (ph + pl + pc) / 3
            bc = (ph + pl) / 2
            tc = 2 * pp - bc
            cprTop = math.max(tc, bc)
            cprBot = math.min(tc, bc)
            tight = cprTop - cprBot < dayAtr * narrow
            upNow = tight and close > cprTop and close > vwap
            dnNow = tight and close < cprBot and close < vwap
            first = tod >= dayStart and tod[1] < dayStart
            long = upNow and (first or not upNow[1])
            short = dnNow and (first or not dnNow[1])
            stopLong = cprBot
            stopShort = cprTop`,
        rules: ['The central pivot range is narrower than {narrow}× the daily ATR', 'The candle closes {above|below} the range', 'It also closes {above|below} VWAP'],
        stop: { type: 'level', x: 0.5, what: 'the other side of the CPR' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price crosses to the other side of the CPR.',
        show: 'cprTop=CPR top; cprBot=CPR bottom; vwap=VWAP',
    },
];

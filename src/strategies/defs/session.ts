import type { Draft } from '../core/types';

/** VWAP, volume, ATR ranges, opening ranges and time-of-day effects. */
export const SESSION: Draft[] = [
    {
        name: 'VWAP Two-Sigma Re-Entry',
        cat: 'VWAP Reversal',
        tf: 5,
        ses: 'afternoon',
        by: 930,
        idea: 'In the slow midday hours, fade a stretch to the outer VWAP band.',
        about: "Between 12:00 and 14:00 price often drifts back to the day's average. The entry waits for a close beyond the second deviation band and then a close back inside it.",
        good: ['side', 'loVol', 'volDn'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { bandX: [2, 'Band width, deviations', 1, 3.5, 0.25] },
        code: `
            [vw, vwUp, vwDn] = ta.vwap(hlc3, newDay, bandX)
            low3 = ta.lowest(low, 3)
            high3 = ta.highest(high, 3)
            long = close[1] < vwDn[1] and close > vwDn and close < vw
            short = close[1] > vwUp[1] and close < vwUp and close > vw
            stopLong = low3
            stopShort = high3
            targetLong = vw
            targetShort = vw`,
        rules: ['The previous candle closed more than {bandX} deviations {below|above} VWAP', 'This candle closes back inside the band'],
        stop: { type: 'level', x: 0.5, what: 'the {lowest low|highest high} of the last 3 candles' },
        target: { type: 'level', x: 1, what: 'VWAP' },
        wrong: 'Price closes outside the band again.',
        show: 'vwUp=Upper band; vw=VWAP; vwDn=Lower band',
    },
    {
        name: 'First VWAP Pullback',
        cat: 'VWAP Reversal',
        tf: 3,
        ses: 'early',
        idea: 'If price has stayed above VWAP all morning, buy its first touch.',
        about: 'Staying on one side of VWAP for a long run of candles shows steady one-way demand. The first return to the average price of the day is where buyers who missed the move usually step in.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { hold: [15, 'Candles on one side', 8, 60], near: [0.25, 'Touch distance, × ATR', 0, 1, 0.05] },
        code: `
            heldUp = math.sum(close > vwap ? 1 : 0, hold)
            heldDn = math.sum(close < vwap ? 1 : 0, hold)
            nearUp = low <= vwap + atr * near and close > vwap
            nearDn = high >= vwap - atr * near and close < vwap
            long = heldUp[1] == hold and nearUp and not nearUp[1]
            short = heldDn[1] == hold and nearDn and not nearDn[1]`,
        rules: ['The last {hold} candles all closed {above|below} VWAP', 'This candle comes within {near} ATR of VWAP and the one before had not', 'It still closes {above|below} VWAP'],
        stop: { type: 'atr', x: 1.5 },
        target: { type: 'rr', x: 2 },
        wrong: 'Price closes on the other side of VWAP.',
        show: 'vwap=VWAP',
    },
    {
        name: 'VWAP Reclaim on Volume',
        cat: 'VWAP Breakout',
        tf: 5,
        ses: 'early',
        idea: 'Buy when price takes back VWAP on heavy volume after a spell below it.',
        about: 'After at least ten candles below VWAP, most people who traded today are losing on their buys. A high-volume close back above the line puts them in profit and changes the mood.',
        good: ['volUp', 'hiVol', 'up', 'down'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { away: [10, 'Least candles on the other side', 3, 40], volX: [1.8, 'Volume, × average', 1, 5, 0.1] },
        code: `
            volAvg = ta.sma(volume, 20)
            crossUp = ta.crossover(close, vwap)
            crossDn = ta.crossunder(close, vwap)
            sinceAbove = ta.barssince(close > vwap)
            sinceBelow = ta.barssince(close < vwap)
            long = crossUp and sinceAbove[1] >= away and volume > volAvg * volX
            short = crossDn and sinceBelow[1] >= away and volume > volAvg * volX`,
        rules: ['Price spent at least {away} candles {below|above} VWAP', 'The candle closes {above|below} VWAP', 'Volume is more than {volX}× its 20-candle average'],
        stop: { type: 'atr', x: 1.5 },
        target: { type: 'rr', x: 2 },
        wrong: 'Price loses VWAP again.',
        show: 'vwap=VWAP',
    },
    {
        name: 'Weekly VWAP Break',
        cat: 'VWAP Breakout',
        tf: 60,
        ses: 'full',
        idea: "Trade the side of the week's average price, once today's average agrees.",
        about: 'VWAP can be anchored to Monday instead of midnight. That line is the average price everyone paid this week. Crossing it with the daily VWAP on the same side is a slower signal with more weight.',
        good: ['up', 'down', 'volUp'],
        on: ['crypto', 'index', 'commodity'],
        p: { settle: [12, 'Skip first candles of the week', 2, 48] },
        code: `
            [wv, wvUp, wvDn] = ta.vwap(hlc3, newWeek, 1)
            sinceWeek = ta.barssince(newWeek)
            crossUp = ta.crossover(close, wv)
            crossDn = ta.crossunder(close, wv)
            long = crossUp and close > vwap and sinceWeek >= settle
            short = crossDn and close < vwap and sinceWeek >= settle`,
        rules: ['At least {settle} candles have passed since the week began', 'The candle closes {above|below} the weekly VWAP', 'It also closes {above|below} the daily VWAP'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'none' },
        trail: [3],
        wrong: 'Price returns to the other side of the weekly VWAP.',
        show: 'wv=Weekly VWAP; vwap=Daily VWAP',
    },
    {
        name: '15-Minute Opening Range Breakout',
        cat: 'Opening Range Breakout',
        tf: 5,
        ses: 'early',
        idea: 'Mark the first 15 minutes and trade the first close outside.',
        about: 'The opening minutes hold the most news and orders of the day. The range they set often shows which side is stronger. The stop sits in the middle of the range, so a wide range means a smaller position.',
        good: ['up', 'down', 'hiVol', 'volUp'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { mins: [15, 'Range length, minutes', 5, 60, 5] },
        code: `
            orHigh = f_winHigh(dayStart, dayStart + mins)
            orLow = f_winLow(dayStart, dayStart + mins)
            long = close > orHigh and not (close[1] > orHigh[1])
            short = close < orLow and not (close[1] < orLow[1])
            stopLong = (orHigh + orLow) / 2
            stopShort = (orHigh + orLow) / 2`,
        rules: ['The high and low of the first {mins} minutes are marked', 'The candle closes {above the high|below the low} and the one before had not'],
        stop: { type: 'level', x: 0.1, what: 'the middle of the opening range' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price returns to the middle of the range.',
        show: 'orHigh=Opening high; orLow=Opening low',
    },
    {
        name: 'Opening Range Failure',
        cat: 'Opening Range Breakout',
        tf: 3,
        ses: 'early',
        idea: 'When an opening breakout falls back inside within a few candles, trade the other way.',
        about: 'Many opening breakouts fail. When price closes back inside the range quickly, the people who bought the breakout are trapped and the other side of the range becomes the target.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { mins: [15, 'Range length, minutes', 5, 60, 5], most: [6, 'Most candles outside', 2, 20] },
        code: `
            orHigh = f_winHigh(dayStart, dayStart + mins)
            orLow = f_winLow(dayStart, dayStart + mins)
            above = close > orHigh
            below = close < orLow
            nAbove = math.sum(above ? 1 : 0, most)
            nBelow = math.sum(below ? 1 : 0, most)
            highN = ta.highest(high, most)
            lowN = ta.lowest(low, most)
            long = below[1] and close > orLow and nBelow < most
            short = above[1] and close < orHigh and nAbove < most
            stopLong = lowN
            stopShort = highN
            targetLong = orHigh
            targetShort = orLow`,
        rules: ['Price closed {below|above} the {mins}-minute opening range, for fewer than {most} candles', 'This candle closes back inside'],
        stop: { type: 'level', x: 0.25, what: 'the {lowest low|highest high} of the failed breakout' },
        target: { type: 'level', x: 1, what: 'the other side of the opening range' },
        wrong: 'Price leaves the range again on the same side.',
        show: 'orHigh=Opening high; orLow=Opening low',
    },
    {
        name: 'Initial Balance Extension',
        cat: 'Opening Range Breakout',
        tf: 15,
        ses: [600, 930],
        idea: 'A narrow first hour leaves room to move. Trade its break and aim for one more range.',
        about: 'The first hour is called the initial balance. When it covers only a small part of a normal day, the day usually grows beyond it. The target is the same distance again.',
        good: ['loVol', 'volUp', 'up', 'down'],
        on: ['crypto', 'index', 'commodity'],
        p: { mins: [60, 'First period, minutes', 30, 120, 15], narrow: [0.45, 'Widest first period, × daily ATR', 0.1, 1, 0.05] },
        code: `
            ibHigh = f_winHigh(dayStart, dayStart + mins)
            ibLow = f_winLow(dayStart, dayStart + mins)
            size = ibHigh - ibLow
            dayAtr = htf("D", ta.atr(14))
            tight = size < dayAtr * narrow
            long = tight and close > ibHigh and not (close[1] > ibHigh[1])
            short = tight and close < ibLow and not (close[1] < ibLow[1])
            stopLong = ibHigh - size * 0.5
            stopShort = ibLow + size * 0.5
            targetLong = ibHigh + size
            targetShort = ibLow - size`,
        rules: ['The first {mins} minutes covered less than {narrow}× the daily ATR', 'The candle closes {above the high|below the low} of that period'],
        stop: { type: 'level', x: 0.1, what: 'the middle of the first period' },
        target: { type: 'level', x: 1, what: 'one full range beyond the break' },
        wrong: 'Price returns to the middle of the first-hour range.',
        show: 'ibHigh=First-hour high; ibLow=First-hour low',
    },
    {
        name: 'Value Area Re-Entry',
        cat: 'Volume Profile',
        tf: 30,
        ses: 'full',
        idea: "If the day starts outside yesterday's value area and price gets back in, expect it to cross to the other side.",
        about: "The value area held 70% of yesterday's volume. The so-called 80% rule says that once price is accepted back inside, it often travels all the way across. Two closes inside count as acceptance.",
        good: ['side', 'volDn'],
        on: ['crypto', 'index', 'commodity'],
        p: { rows: [40, 'Profile rows', 15, 100, 5] },
        code: `
            [poc, vah, val] = f_profile(rows)
            first = tod >= dayStart and (newDay or tod[1] < dayStart)
            dayOpen = ta.valuewhen(first, open, 0)
            inside = close > val and close < vah
            long = dayOpen < val and inside and inside[1] and not inside[2]
            short = dayOpen > vah and inside and inside[1] and not inside[2]
            stopLong = val
            stopShort = vah
            targetLong = vah
            targetShort = val`,
        rules: ["The day opens {below|above} yesterday's value area", 'Two candles in a row close back inside it'],
        stop: { type: 'level', x: 0.75, what: 'the {bottom|top} of the value area' },
        target: { type: 'level', x: 1, what: 'the {top|bottom} of the value area' },
        wrong: 'Price leaves the value area on the side it came from.',
        show: 'vah=Value area high; poc=POC; val=Value area low',
    },
    {
        name: 'Previous Day POC Bounce',
        cat: 'Volume Profile',
        tf: 15,
        ses: 'full',
        idea: "Yesterday's busiest price acts as a magnet and a floor. Buy a touch that holds in an uptrend.",
        about: 'The point of control (POC) is the price where the most volume traded. Many positions were opened there, so the first test the next day often gets defended.',
        good: ['up', 'down'],
        on: ['crypto', 'index', 'commodity'],
        p: { rows: [40, 'Profile rows', 15, 100, 5], trend: [50, 'Trend EMA', 20, 200] },
        code: `
            [poc, vah, val] = f_profile(rows)
            eTrend = ta.ema(close, trend)
            long = low <= poc and close > poc and close[1] > poc and close > eTrend and close > open
            short = high >= poc and close < poc and close[1] < poc and close < eTrend and close < open
            stopLong = poc
            stopShort = poc`,
        rules: ['Price is {above|below} EMA {trend}', "The candle touches yesterday's POC from {above|below}", 'It closes back {above|below} the POC as a {green|red} candle'],
        stop: { type: 'level', x: 1, what: 'the POC' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price closes through the POC.',
        show: 'poc=POC; eTrend=Trend EMA',
    },
    {
        name: 'Triple Volume Burst',
        cat: 'Relative Volume Breakout',
        tf: 1,
        ses: 'early',
        idea: 'Join a 1-minute range break that comes with three times normal volume.',
        about: 'Volume is the fuel of a fast move. Three times the average while price breaks a 20-minute range shows urgent orders. Trades last only minutes, so charges and slippage decide whether this works.',
        good: ['volUp', 'hiVol'],
        on: ['crypto', 'index'],
        p: { volX: [3, 'Volume, × average', 1.5, 8, 0.5], brk: [20, 'Range length', 5, 60], close0: [70, 'Close in strongest, %', 50, 95, 5] },
        code: `
            volAvg = ta.sma(volume, 20)
            hh = ta.highest(high, brk)
            ll = ta.lowest(low, brk)
            place = (close - low) / (high - low) * 100
            burst = volume > volAvg[1] * volX
            long = burst and close > hh[1] and place >= close0
            short = burst and close < ll[1] and place <= 100 - close0`,
        rules: ['Volume is more than {volX}× the average of the previous 20 candles', 'The candle closes {above|below} the {brk}-candle range', 'It closes in the {top|bottom} {100-close0}% of its own range'],
        stop: { type: 'atr', x: 2 },
        target: { type: 'rr', x: 2 },
        limit: 30,
        wrong: 'The next candles give back the burst.',
        show: 'hh=Range high; ll=Range low',
    },
    {
        name: 'Volume Dry-Up Breakout',
        cat: 'Relative Volume Breakout',
        tf: 3,
        ses: 'full',
        idea: 'Wait until volume nearly disappears, then trade the first busy candle out of the box.',
        about: 'When volume dries up, both sides have stopped trading and a small box forms. The first candle with real volume to close outside shows who has come back.',
        good: ['loVol', 'volDn', 'volUp'],
        on: ['crypto', 'index', 'stocks'],
        p: { box: [6, 'Box length, candles', 3, 20], dry: [0.7, 'Quiet volume, × average', 0.3, 1, 0.05], volX: [1.6, 'Breakout volume, × average', 1, 5, 0.1] },
        code: `
            volAvg = ta.sma(volume, 50)
            dried = math.sum(volume < volAvg * dry ? 1 : 0, box)
            hh = ta.highest(high, box)
            ll = ta.lowest(low, box)
            ready = dried[1] >= box - 1
            long = ready and volume > volAvg * volX and close > hh[1]
            short = ready and volume > volAvg * volX and close < ll[1]
            stopLong = ll
            stopShort = hh`,
        rules: ['At least all but one of the last {box} candles had volume under {dry}× average', 'The candle has more than {volX}× average volume', 'It closes {above|below} the box'],
        stop: { type: 'level', x: 0.2, what: 'the other side of the box' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price falls back into the box.',
        show: 'hh=Box high; ll=Box low',
    },
    {
        name: 'Open Plus Daily ATR Break',
        cat: 'ATR-Based Breakout',
        tf: 15,
        ses: 'day',
        idea: "When price travels 40% of a normal day's range from the open, the day has picked a side.",
        about: "Larry Williams' volatility breakout. Instead of a chart level, the trigger is a distance from the day's opening price, measured with the daily ATR. The opening price is the stop.",
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity'],
        p: { k: [0.4, 'Trigger, × daily ATR', 0.1, 1, 0.05], goal: [1, 'Target, × daily ATR', 0.5, 2, 0.1] },
        code: `
            dayAtr = htf("D", ta.atr(14))
            first = tod >= dayStart and (newDay or tod[1] < dayStart)
            dayOpen = ta.valuewhen(first, open, 0)
            buyAt = dayOpen + dayAtr * k
            sellAt = dayOpen - dayAtr * k
            long = close > buyAt and not (close[1] > buyAt[1])
            short = close < sellAt and not (close[1] < sellAt[1])
            stopLong = dayOpen
            stopShort = dayOpen
            targetLong = dayOpen + dayAtr * goal
            targetShort = dayOpen - dayAtr * goal`,
        rules: ["The candle closes more than {k}× the daily ATR {above|below} the day's opening price"],
        stop: { type: 'level', x: 0, what: "the day's opening price" },
        target: { type: 'level', x: 1, what: '{goal}× the daily ATR from the open' },
        wrong: "Price returns to the day's opening price.",
        show: 'buyAt=Buy trigger; dayOpen=Day open; sellAt=Sell trigger',
    },
    {
        name: 'Chandelier Exit Flip',
        cat: 'ATR-Based Breakout',
        tf: 120,
        ses: 'full',
        idea: 'Hang a stop three ATRs from the recent high. When it breaks, the trend has changed.',
        about: 'The chandelier exit was designed as a trailing stop. Used as an entry, a close through it shows price has moved further than normal noise allows. The same tool then trails the trade.',
        good: ['up', 'down', 'hiVol'],
        on: ['crypto', 'index', 'commodity', 'currency'],
        p: { len: [22, 'Look-back', 10, 60], mult: [3, 'Distance, × ATR', 1.5, 6, 0.25] },
        code: `
            dir = f_chandDir(len, mult)
            long = dir > 0 and dir[1] < 0
            short = dir < 0 and dir[1] > 0
            exitLong = dir < 0
            exitShort = dir > 0`,
        rules: ['The candle closes beyond the chandelier line ({len}, {mult} ATR), so the direction flips {up|down}'],
        exit: 'The chandelier direction flips back',
        stop: { type: 'atr', x: 3 },
        target: { type: 'none' },
        trail: [3],
        wrong: 'The chandelier line breaks on the other side.',
        show: '',
        osc: 'dir=Chandelier direction',
        marks: [0],
    },
    {
        name: 'Three-ATR Overstretch',
        cat: 'ATR-Based Reversal',
        tf: 15,
        ses: 'full',
        idea: 'When price is three ATRs from its 20 EMA and turns, trade the trip back.',
        about: 'ATR gives a fair measure of how far is too far on any instrument. The strategy waits for a green candle after the stretch, because fast moves can always go further.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { len: [20, 'Average length', 10, 60], far: [3, 'Stretch, × ATR', 1.5, 6, 0.25] },
        code: `
            mean = ta.ema(close, len)
            dist = (close - mean) / atr
            distLo = ta.lowest(dist, 3)
            distHi = ta.highest(dist, 3)
            low3 = ta.lowest(low, 3)
            high3 = ta.highest(high, 3)
            long = distLo <= -far and close > open and close > close[1]
            short = distHi >= far and close < open and close < close[1]
            stopLong = low3
            stopShort = high3
            targetLong = mean
            targetShort = mean`,
        rules: ['Within the last 3 candles, price closed {far} ATR or more {below|above} EMA {len}', 'A {green|red} candle closes {above|below} the previous close'],
        stop: { type: 'level', x: 0.5, what: 'the {lowest low|highest high} of the last 3 candles' },
        target: { type: 'level', x: 1, what: 'EMA {len}' },
        opp: 'ignore',
        wrong: 'Price makes a new extreme.',
        show: 'mean=EMA',
        osc: 'dist=Distance (ATR)',
        marks: [-3, 0, 3],
    },
    {
        name: 'Daily Range Exhaustion',
        cat: 'ATR-Based Reversal',
        tf: 15,
        ses: 'extended',
        idea: 'Late in the day, once price has covered more than its usual range, fade the edge.',
        about: 'Every instrument has an average daily range. When 120% of it is used up by the evening, further progress is unlikely, so a weak candle near the edge is sold and a strong one near the low is bought.',
        good: ['side', 'hiVol'],
        on: ['crypto', 'commodity'],
        p: { used: [1.2, 'Range used, × average', 0.7, 2.5, 0.05], days: [14, 'Average over, days', 5, 40] },
        code: `
            avgRange = htf("D", ta.sma(high - low, days))
            dHigh = f_dayHigh()
            dLow = f_dayLow()
            spent = (dHigh - dLow) / avgRange
            sinceHigh = ta.barssince(high >= dHigh)
            sinceLow = ta.barssince(low <= dLow)
            long = spent >= used and sinceLow <= 3 and close > high[1]
            short = spent >= used and sinceHigh <= 3 and close < low[1]
            stopLong = dLow
            stopShort = dHigh`,
        rules: ["Today's range is at least {used}× the {days}-day average", "The day's {low|high} was made within the last 3 candles", "The candle closes {above the previous candle's high|below the previous candle's low}"],
        stop: { type: 'level', x: 0.3, what: "the day's {low|high}" },
        target: { type: 'rr', x: 1.5 },
        wrong: "Price makes a new {low|high} for the day.",
        show: 'dHigh=Day high; dLow=Day low',
    },
    {
        name: 'Opening Drive',
        cat: 'Time of Day',
        tf: 1,
        ses: 'opening',
        idea: 'If the first five minutes go straight in one direction, follow them.',
        about: 'A drive is an opening with almost no pullback. It shows one side is in a hurry. The decision is made once, right after the first five minutes, and never again that day.',
        good: ['volUp', 'hiVol', 'up', 'down'],
        on: ['crypto', 'index', 'commodity'],
        p: { mins: [5, 'Drive length, minutes', 3, 15], size: [2, 'Least drive, × ATR', 1, 10, 0.5], place: [65, 'Close in strongest, %', 55, 95, 5] },
        code: `
            wHigh = f_winHigh(dayStart, dayStart + mins)
            wLow = f_winLow(dayStart, dayStart + mins)
            drive = wHigh - wLow
            done = tod >= dayStart + mins and tod[1] < dayStart + mins
            spot = (close[1] - wLow) / drive * 100
            big = done and drive > atr * size
            long = big and spot >= place and close > wLow + drive / 2
            short = big and spot <= 100 - place and close < wHigh - drive / 2
            stopLong = wLow + drive * 0.4
            stopShort = wHigh - drive * 0.4`,
        rules: ['The first {mins} minutes cover more than {size} ATR', 'They end in the {top|bottom} {100-place}% of that range', 'The next candle does not give back half of the drive'],
        stop: { type: 'level', x: 0.2, what: 'just past the middle of the drive' },
        target: { type: 'rr', x: 2 },
        wrong: 'Half of the drive is given back.',
        show: 'wHigh=Drive high; wLow=Drive low',
    },
    {
        name: 'Morning Move into the Close',
        cat: 'Time of Day',
        tf: 30,
        ses: 'late',
        by: 930,
        idea: 'When the first hour and the day so far point the same way, trade the last hour in that direction.',
        about: 'Studies of index funds have found that the direction of the first half hour tends to repeat in the last one. This takes a single trade at 14:30 and closes it at the end of the session.',
        good: ['up', 'down', 'volUp'],
        on: ['index', 'stocks', 'crypto'],
        p: { at: ['clock', 870, 'Decide at'], least: [0.25, 'Least move so far, × daily ATR', 0, 1, 0.05] },
        code: `
            dayAtr = htf("D", ta.atr(14))
            first = tod >= dayStart and (newDay or tod[1] < dayStart)
            dayOpen = ta.valuewhen(first, open, 0)
            hourEnd = tod + tfMin >= dayStart + 60 and tod < dayStart + 60
            hourClose = ta.valuewhen(hourEnd, close, 0)
            now = tod + tfMin >= at and tod < at
            early = hourClose - dayOpen
            soFar = close - dayOpen
            long = now and early > 0 and soFar > dayAtr * least
            short = now and early < 0 and soFar < -dayAtr * least`,
        rules: ['At {at} IST, the first hour of the day was {up|down}', 'The day so far is {up|down} by more than {least}× the daily ATR'],
        stop: { type: 'atr', x: 1.5 },
        target: { type: 'none' },
        wrong: 'Price moves against the morning direction.',
        show: 'dayOpen=Day open',
    },
    {
        name: 'Lunch-Hour Range Fade',
        cat: 'Time of Day',
        tf: 5,
        ses: 'afternoon',
        by: 930,
        idea: 'Between 12:00 and 14:00, fade the edges of the 10:00 to 12:00 range while volume is low.',
        about: 'Midday is the quietest part of the Indian session. Breaks out of the late-morning range often fail then, so a touch of the edge on ordinary volume is traded back to the middle.',
        good: ['side', 'loVol', 'volDn'],
        on: ['crypto', 'index', 'stocks', 'commodity'],
        p: { rFrom: ['clock', 600, 'Range starts'], rTo: ['clock', 720, 'Range ends'], volX: [1.2, 'Most volume, × average', 0.5, 3, 0.1] },
        code: `
            rTop = f_winHigh(rFrom, rTo)
            rBot = f_winLow(rFrom, rTo)
            volAvg = ta.sma(volume, 50)
            calm = volume < volAvg * volX
            long = calm and low <= rBot and close > rBot
            short = calm and high >= rTop and close < rTop
            stopLong = rBot
            stopShort = rTop
            targetLong = (rTop + rBot) / 2
            targetShort = (rTop + rBot) / 2`,
        rules: ['The range from {rFrom} to {rTo} IST is marked', 'The candle touches the {bottom|top} of the range and closes back inside', 'Volume is below {volX}× its 50-candle average'],
        stop: { type: 'level', x: 0.8, what: 'the edge of the range' },
        target: { type: 'level', x: 1, what: 'the middle of the range' },
        opp: 'ignore',
        wrong: 'Price closes outside the range.',
        show: 'rTop=Range high; rBot=Range low',
    },
    {
        name: 'Overnight Gap Fill',
        cat: 'Time of Day',
        tf: 5,
        ses: 'opening',
        idea: 'When the day starts far from the last close, trade the return once price turns.',
        about: 'A gap on no real news often fills. For shares the gap is from the last close to the open. For 24-hour markets it is the move between 21:00 last night and 9:00 this morning.',
        good: ['side', 'hiVol'],
        on: ['index', 'stocks', 'crypto', 'commodity'],
        p: { least: [0.3, 'Least gap, × daily ATR', 0.05, 1.5, 0.05] },
        code: `
            dayAtr = htf("D", ta.atr(14))
            first = tod >= dayStart and (newDay or tod[1] < dayStart)
            dayOpen = ta.valuewhen(first, open, 0)
            lastBar = tod + tfMin >= dayEnd and tod < dayEnd
            prevClose = ta.valuewhen(lastBar, close, 0)
            gap = dayOpen - prevClose
            low6 = ta.lowest(low, 6)
            high6 = ta.highest(high, 6)
            long = gap < -dayAtr * least and close > high[1] and close > open and close < prevClose
            short = gap > dayAtr * least and close < low[1] and close < open and close > prevClose
            stopLong = low6
            stopShort = high6
            targetLong = prevClose
            targetShort = prevClose`,
        rules: ['The day starts at least {least}× the daily ATR {below|above} the last close', 'A {green|red} candle closes {above the previous high|below the previous low}'],
        stop: { type: 'level', x: 0.3, what: 'the {lowest low|highest high} of the last 6 candles' },
        target: { type: 'level', x: 1, what: 'the last close' },
        wrong: 'Price extends the gap.',
        show: 'prevClose=Last close; dayOpen=Day open',
    },
    {
        name: 'US-Open Range Break',
        cat: 'Time of Day',
        tf: 5,
        ses: [1140, 1260],
        idea: 'Trade the break of the 18:00 to 19:00 range when US markets come alive.',
        about: 'US shares open at 19:00 IST in summer and 20:00 IST in winter, and crypto and commodities often move sharply around then. A calm hour beforehand gives a tight range and a small stop. NSE is closed at this time.',
        good: ['volUp', 'hiVol', 'up', 'down'],
        on: ['crypto', 'commodity'],
        p: { rFrom: ['clock', 1080, 'Range starts'], rTo: ['clock', 1140, 'Range ends'], calm: [0.35, 'Widest range, × daily ATR', 0.1, 1, 0.05] },
        code: `
            rTop = f_winHigh(rFrom, rTo)
            rBot = f_winLow(rFrom, rTo)
            dayAtr = htf("D", ta.atr(14))
            tight = rTop - rBot < dayAtr * calm
            long = tight and close > rTop and not (close[1] > rTop[1])
            short = tight and close < rBot and not (close[1] < rBot[1])
            stopLong = (rTop + rBot) / 2
            stopShort = (rTop + rBot) / 2`,
        rules: ['The range from {rFrom} to {rTo} IST is narrower than {calm}× the daily ATR', 'The candle closes {above|below} that range'],
        stop: { type: 'level', x: 0.2, what: 'the middle of the range' },
        target: { type: 'rr', x: 2 },
        wrong: 'Price returns to the middle of the range.',
        show: 'rTop=Range high; rBot=Range low',
    },
    {
        name: 'Volume Absorption Reversal',
        cat: 'Volume Climax',
        tf: 1,
        ses: 'full',
        idea: 'Huge volume that moves price nowhere, at a new low, means someone is absorbing the selling.',
        about: 'Normally heavy volume makes a large candle. When it makes a tiny one at a 30-minute low, a large buyer is taking everything offered. The next candle has to close higher before the trade is taken.',
        good: ['hiVol', 'volUp', 'side'],
        on: ['crypto', 'index'],
        p: { volX: [2.5, 'Volume, × average', 1.5, 6, 0.25], small: [0.4, 'Largest body, × ATR', 0.1, 1, 0.05], brk: [30, 'New low over, candles', 10, 90] },
        code: `
            volAvg = ta.sma(volume, 30)
            ll = ta.lowest(low, brk)
            hh = ta.highest(high, brk)
            body = math.abs(close - open)
            soaked = volume > volAvg[1] * volX and body < atr * small
            atLow = soaked and low <= ll
            atHigh = soaked and high >= hh
            long = atLow[1] and close > high[1]
            short = atHigh[1] and close < low[1]
            stopLong = ll
            stopShort = hh`,
        rules: ['A candle at a {brk}-candle {low|high} has over {volX}× average volume but a body under {small} ATR', 'The next candle closes {above its high|below its low}'],
        stop: { type: 'level', x: 0.4, what: 'the {brk}-candle {low|high}' },
        target: { type: 'rr', x: 2 },
        limit: 45,
        wrong: 'Price breaks the absorption candle.',
        show: '',
    },
];

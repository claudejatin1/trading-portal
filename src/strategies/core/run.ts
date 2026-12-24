/** Runs a strategy configuration on a market's candles. */
import { DAY, MIN, istMinute, lowerBound, tradingDay, type Bars } from './bars';
import { defaultConfig, program, ruleParams, type StrategyConfig } from './config';
import { simulate, type SimInput, type SimResult } from './engine';
import { DataContext, Evaluator } from './lang';
import { anchorMin, hoursOn, type Charges, type Exchange } from './markets';
import { computeStats, type Stats } from './metrics';
import { byRegime, regimes, type RegimeId, type RegimeStat } from './regime';
import type { StrategyDef } from './types';

/** One instrument's candles on one timeframe, with its trading details. */
export interface Market {
    ex: Exchange;
    symbol: string;
    tick: number;
    qtyStep: number;
    pointValue: number;
    ctx: DataContext;
}

export function makeMarket(bars: Bars, ex: Exchange, o: { symbol: string; tick?: number; qtyStep?: number; pointValue?: number; pair?: Bars | null; memo?: number }): Market {
    return {
        ex,
        symbol: o.symbol,
        tick: o.tick && o.tick > 0 ? o.tick : inferTick(bars),
        qtyStep: o.qtyStep && o.qtyStep > 0 ? o.qtyStep : ex.qtyStep,
        pointValue: o.pointValue ?? 1,
        ctx: new DataContext(bars, anchorMin(ex), o.pair ?? null, o.memo),
    };
}

/** Smallest price step seen in the data: 0.05, 0.01, 0.0001 and so on. */
export function inferTick(b: Bars): number {
    let dec = 0;
    const n = Math.min(b.n, 2000);
    for (let i = b.n - n; i < b.n; i++) {
        for (const p of [b.open[i]!, b.high[i]!, b.low[i]!, b.close[i]!]) {
            while (dec < 8 && Math.abs(p * 10 ** dec - Math.round(p * 10 ** dec)) > 1e-6) dec++;
        }
    }
    const unit = 10 ** -dec;
    for (const m of [50, 25, 10, 5]) {
        let ok = true;
        for (let i = b.n - n; ok && i < b.n; i++) ok = Math.abs((b.close[i]! / unit) % m) < 1e-6 && Math.abs((b.high[i]! / unit) % m) < 1e-6;
        if (ok && n > 50) return unit * m;
    }
    return unit;
}

export interface MoneySettings {
    capital: number;
    charges: Charges;
    intrabar: 'worst' | 'path';
}

// ── clock columns ──────────────────────────────────────────────────────────────────

interface Clock {
    canEnter: Uint8Array;
    mustExit: Uint8Array | null;
    dayEnd: Uint8Array | null;
}
const clocks = new WeakMap<Bars, Map<string, Clock>>();

/** Which candles may lead to a new trade, which force an open one to close, and which end a day. */
export function clockColumns(b: Bars, ex: Exchange, c: Pick<StrategyConfig, 'start' | 'end' | 'intraday' | 'exitBy'>): Clock {
    let byKey = clocks.get(b);
    if (!byKey) clocks.set(b, (byKey = new Map()));
    const key = `${ex.id}|${c.start}|${c.end}|${c.intraday}|${c.exitBy}`;
    const hit = byKey.get(key);
    if (hit) return hit;
    const n = b.n;
    const canEnter = new Uint8Array(n);
    const mustExit = c.intraday ? new Uint8Array(n) : null;
    const dayEnd = c.intraday ? new Uint8Array(n) : null;
    for (let i = 0; i < n; i++) {
        const open = b.time[i]!;
        const h = hoursOn(ex, open);
        let end = open + b.tf * MIN;
        if (h) end = Math.min(end, tradingDay(open) * DAY + (h.close - 330) * MIN);
        const t = istMinute(end);
        // Orders are filled on the next candle, so a fixed close needs one candle to spare.
        const lastCall = h ? h.close - b.tf : 1e9;
        const out = Math.min(c.exitBy, lastCall);
        const closing = c.intraday && (t >= out || t < Math.min(c.start, 540));
        const from = h ? Math.max(c.start, h.open) : c.start;
        canEnter[i] = t >= from && t < c.end && !closing && (!h || t < h.close) ? 1 : 0;
        if (mustExit && closing) mustExit[i] = 1;
        if (dayEnd && i < n - 1 && tradingDay(b.time[i + 1]!) !== tradingDay(open)) dayEnd[i] = 1;
    }
    const out = { canEnter, mustExit, dayEnd };
    byKey.set(key, out);
    if (byKey.size > 40) byKey.delete(byKey.keys().next().value!);
    return out;
}

// ── running ────────────────────────────────────────────────────────────────────────

const dayBounds = (ex: Exchange): { dayStart: number; dayEnd: number } =>
    ex.always ? { dayStart: 540, dayEnd: 1260 } : { dayStart: ex.hours[0]!.open, dayEnd: ex.hours[0]!.close };

/** Work out every rule on every candle. */
export function evaluate(d: StrategyDef, c: StrategyConfig, m: Market): Evaluator {
    const ev = new Evaluator(m.ctx, { params: ruleParams(c), ...dayBounds(m.ex) });
    ev.run(program(d, c));
    return ev;
}

export function simInput(ev: Evaluator, c: StrategyConfig, m: Market, money: MoneySettings): SimInput {
    const none = new Float64Array(0);
    const clock = clockColumns(m.ctx.bars, m.ex, c);
    const buy = { go: ev.column('goLong'), exit: ev.column('exitLong'), stop: ev.column('stopDistLong') ?? none, target: ev.column('targetDistLong') };
    const sell = { go: ev.column('goShort'), exit: ev.column('exitShort'), stop: ev.column('stopDistShort') ?? none, target: ev.column('targetDistShort') };
    // An anti strategy with the original's stop and target sizes is the same trade with its direction
    // turned round, so each side simply reads the other side's rules.
    const [long, short] = c.anti === 'same' ? [sell, buy] : [buy, sell];
    return {
        goLong: long.go,
        goShort: short.go,
        exitLong: long.exit,
        exitShort: short.exit,
        stopL: long.stop,
        stopS: short.stop,
        tgtL: long.target,
        tgtS: short.target,
        trail: ev.column('trailDist'),
        trailStart: c.trailStart,
        maxBars: c.limit,
        onOpposite: c.opp,
        canEnter: clock.canEnter,
        mustExit: clock.mustExit,
        dayEnd: clock.dayEnd,
        sizing: c.sizing,
        capital: money.capital,
        charges: money.charges,
        tick: m.tick,
        qtyStep: m.qtyStep,
        pointValue: m.pointValue,
        intrabar: money.intrabar,
        mirror: c.anti === 'swap',
    };
}

/** Share of the data that counts as in-sample when no optimizer has been used. */
export const IN_SAMPLE = 0.7;
export const WINDOWS = 5;

export interface Backtest {
    sim: SimResult;
    all: Stats;
    /** First 70% of the data, or everything the optimizer saw. */
    inS: Stats;
    /** The rest: data that played no part in choosing the settings. */
    outS: Stats;
    /** Same settings on five equal stretches of time, oldest first. */
    windows: Stats[];
    splitIdx: number;
    regimes: Record<RegimeId, RegimeStat>;
}

export function backtest(d: StrategyDef, c: StrategyConfig, m: Market, money: MoneySettings, o: { from?: number; to?: number; detail?: boolean; ev?: Evaluator } = {}): Backtest {
    const b = m.ctx.bars;
    const a = o.from != null ? lowerBound(b.time, o.from) : 0;
    const z = o.to != null ? lowerBound(b.time, o.to) : b.n;
    const ev = o.ev ?? evaluate(d, c, m);
    const sim = simulate(b, simInput(ev, c, m, money), a, z, o.detail);
    const per = m.ex.daysPerYear;
    const stat = (x: number, y: number): Stats => computeStats(b, sim, money.capital, per, x, y);
    let split = a + Math.floor((z - a) * IN_SAMPLE);
    if (c.fitTo != null) split = Math.max(a, Math.min(z, lowerBound(b.time, c.fitTo)));
    const windows: Stats[] = [];
    for (let k = 0; k < WINDOWS; k++) windows.push(stat(a + Math.floor(((z - a) * k) / WINDOWS), a + Math.floor(((z - a) * (k + 1)) / WINDOWS)));
    return { sim, all: stat(a, z), inS: stat(a, split), outS: stat(split, z), windows, splitIdx: split, regimes: byRegime(regimes(m.ctx), sim.trades) };
}

export { defaultConfig };

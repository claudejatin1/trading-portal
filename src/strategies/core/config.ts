/** A strategy's settings, and turning them into runnable rules. */
import { parseProgram, type Stmt } from './lang';
import { HIGHER, stepUp } from './markets';
import type { Sizing } from './engine';
import type { StrategyDef } from './types';

/** Optional checks that can be added to any strategy. 0 = off. */
export interface Filters {
    /** Trade only on the side of this EMA. */
    trend: number;
    /** Least ADX(14). */
    adxMin: number;
    /** Least volume as a multiple of its 20-candle average. */
    volX: number;
    /** ATR rank over 200 candles must be between these (0 and 100 = off). */
    atrLo: number;
    atrHi: number;
    /** Skip signals on candles larger than this many ATRs. */
    maxCandle: number;
}

export interface StrategyConfig {
    id: string;
    tf: number;
    /** Entry window, minutes after midnight IST. */
    start: number;
    end: number;
    /** Close every trade by `exitBy` the same day. Off = trades may run overnight. */
    intraday: boolean;
    exitBy: number;
    sides: 'both' | 'long' | 'short';
    params: Record<string, number>;
    atrLen: number;
    stopX: number;
    targetX: number;
    /** Trailing stop in ATRs, 0 = off. Starts once profit reaches `trailStart` times the first risk. */
    trailX: number;
    trailStart: number;
    /** Close after this many candles, 0 = off. */
    limit: number;
    opp: 'reverse' | 'exit' | 'ignore';
    /** With a price-level target: skip trades whose target is closer than this many times the stop distance. */
    minReward: number;
    /** ATR bands drawn on the chart. */
    bandX: number;
    filters: Filters;
    sizing: Sizing;
    /** Set by the optimizer: data up to this time was used to choose the settings. */
    fitTo?: number;
    /**
     * Anti strategy: trade against every signal. `swap` is the exact opposite trade, taken at the same
     * moment and size, so the original's stop-loss is its target and the original's target its stop-loss.
     * `same` turns only the direction round and keeps the stop and target as far away as the original's.
     * Absent = the strategy as written.
     */
    anti?: 'swap' | 'same';
}

export const NO_FILTERS: Filters = { trend: 0, adxMin: 0, volX: 0, atrLo: 0, atrHi: 100, maxCandle: 0 };

export function defaultConfig(d: StrategyDef): StrategyConfig {
    return {
        id: d.id,
        tf: d.tf,
        start: d.start,
        end: d.end,
        intraday: d.tf < 60,
        exitBy: d.by ?? 1260,
        sides: d.sides,
        params: Object.fromEntries(d.params.map((p) => [p.key, p.def])),
        atrLen: d.atr ?? 14,
        stopX: d.stop.x,
        targetX: d.target.x ?? 0,
        trailX: d.trail?.[0] ?? 0,
        trailStart: d.trail?.[1] ?? 0,
        limit: d.limit ?? 0,
        opp: d.opp ?? 'reverse',
        minReward: 0.5,
        bandX: 2,
        filters: { ...NO_FILTERS },
        sizing: { mode: 'risk', value: 1, maxLev: 1 },
    };
}

/** Move a configuration to another timeframe. A larger-timeframe setting moves with it. */
export function withTimeframe(d: StrategyDef, c: StrategyConfig, tf: number): StrategyConfig {
    const params = { ...c.params };
    for (const p of d.params) {
        if (p.kind !== 'tf') continue;
        const cur = params[p.key]!;
        if (tf === d.tf) params[p.key] = p.def;
        else if (cur <= tf || cur % tf !== 0 || cur > tf * 24) params[p.key] = stepUp(tf);
    }
    return { ...c, tf, params, intraday: tf === d.tf ? d.tf < 60 : tf < 60 };
}

/** Larger timeframes that line up with `tf`. */
export const higherOptions = (tf: number): number[] => HIGHER.filter((h) => h > tf && h % tf === 0);

export function sameConfig(a: StrategyConfig, b: StrategyConfig): boolean {
    const clean = (c: StrategyConfig) =>
        JSON.stringify(
            Object.entries({ ...c, fitTo: undefined, params: Object.entries(c.params).sort() })
                .filter(([, v]) => v !== undefined)
                .sort(([x], [y]) => (x < y ? -1 : 1)),
        );
    return clean(a) === clean(b);
}

/**
 * The same settings with every trade turned round, or turned back again. "Buy only" becomes "sell only",
 * so both ways act on the same signals.
 */
export function opposite(c: StrategyConfig, mode: 'swap' | 'same' = 'swap'): StrategyConfig {
    const { anti, ...rest } = c;
    const sides = c.sides === 'both' ? 'both' : c.sides === 'long' ? 'short' : 'long';
    return anti ? { ...rest, sides } : { ...rest, sides, anti: mode };
}

/**
 * Which of the strategy's own signals are used. `sides` is about the trades really taken, and an anti
 * strategy buys on sell signals, so there "buy only" needs the sell signals.
 */
export function signalSides(d: StrategyDef, c: StrategyConfig): StrategyConfig['sides'] {
    if (d.sides !== 'both') return d.sides;
    if (!c.anti || c.sides === 'both') return c.sides;
    return c.sides === 'long' ? 'short' : 'long';
}

/** Everything the rules can look up by name. */
export function ruleParams(c: StrategyConfig): Record<string, number> {
    const f = c.filters;
    return {
        ...c.params,
        atrLen: c.atrLen,
        stopX: c.stopX,
        targetX: c.targetX,
        trailX: c.trailX,
        minReward: c.minReward,
        fTrend: f.trend,
        fAdxMin: f.adxMin,
        fVolX: f.volX,
        fAtrLo: f.atrLo,
        fAtrHi: f.atrHi,
        fMaxCandle: f.maxCandle,
    };
}

export interface RuleText {
    logic: string;
    filters: string;
    risk: string;
}

/** The full rule text for a configuration: the strategy's own logic, then filters, then stop and target. */
export function ruleText(d: StrategyDef, c: StrategyConfig): RuleText {
    const sides = signalSides(d, c);
    const longs = sides !== 'short';
    const shorts = sides !== 'long';
    const f = c.filters;
    const filters: string[] = [];
    const both: string[] = [];
    let onlyL = '';
    let onlyS = '';
    if (f.trend > 0) {
        filters.push('trendEma = ta.ema(close, fTrend)');
        onlyL = 'close > trendEma';
        onlyS = 'close < trendEma';
    }
    if (f.adxMin > 0) {
        filters.push('[fPlus, fMinus, fAdx] = ta.dmi(14, 14)');
        both.push('fAdx >= fAdxMin');
    }
    if (f.volX > 0) {
        filters.push('fVolAvg = ta.sma(volume, 20)');
        both.push('volume >= fVolAvg * fVolX');
    }
    if (f.atrLo > 0 || f.atrHi < 100) {
        filters.push('atrRank = ta.percentrank(atr / close, 200)');
        both.push('atrRank >= fAtrLo and atrRank <= fAtrHi');
    }
    if (f.maxCandle > 0) both.push('high - low <= atr * fMaxCandle');

    const risk: string[] = [];
    const side = (S: 'Long' | 'Short'): void => {
        const up = S === 'Long';
        risk.push(
            d.stop.type === 'atr'
                ? `stopDist${S} = atr * stopX`
                : `stopDist${S} = math.max(${up ? `close - stop${S}` : `stop${S} - close`} + atr * stopX, atr * 0.5)`,
        );
        const t = d.target.type;
        const target = c.targetX > 0 && t !== 'none';
        if (target) {
            if (t === 'rr') risk.push(`targetDist${S} = stopDist${S} * targetX`);
            else if (t === 'atr') risk.push(`targetDist${S} = atr * targetX`);
            else risk.push(`targetDist${S} = (${up ? `target${S} - close` : `close - target${S}`}) * targetX`);
        }
        const need = [up ? 'long' : 'short', up ? onlyL : onlyS, ...both];
        if (target && t === 'level') need.push(`targetDist${S} >= stopDist${S} * minReward`);
        risk.push(`go${S} = ${need.filter(Boolean).join(' and ')}`);
    };
    if (longs) side('Long');
    if (shorts) side('Short');
    if (c.trailX > 0) risk.push('trailDist = atr * trailX');
    const tidy = d.code
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join('\n');
    return { logic: tidy, filters: filters.join('\n'), risk: risk.join('\n') };
}

export function program(d: StrategyDef, c: StrategyConfig): Stmt[] {
    const t = ruleText(d, c);
    return [...parseProgram('atr = ta.atr(atrLen)'), ...parseProgram(t.logic), ...parseProgram(t.filters), ...parseProgram(t.risk)];
}

/** Plain-language descriptions of a strategy, always using the current settings. */
import { LIB } from './library';
import { parseExpr, parseProgram, walk, type Node } from './lang';
import { signalSides, type StrategyConfig } from './config';
import { clock, tfLong } from './markets';
import type { StrategyDef } from './types';

export type Side = 'long' | 'short';

export const num = (v: number, dec = 4): string => String(Number(v.toFixed(dec)));

/** A setting's value as people read it: 09:00 for clock times, "15 minutes" for timeframes. */
export function paramText(d: StrategyDef, key: string, v: number): string {
    const p = d.params.find((x) => x.key === key);
    return p?.kind === 'clock' ? clock(v) : p?.kind === 'tf' ? tfLong(v).replace(' minute', '-minute').replace(' hour', '-hour').replace(' day', '-day').replace(/s$/, '') : num(v);
}

/** Work out a small sum of settings, such as 100-top. */
export function calc(n: Node, params: Record<string, number>): number {
    switch (n.k) {
        case 'num':
            return n.v;
        case 'id':
            return params[n.name] ?? NaN;
        case 'un':
            return -calc(n.a, params);
        case 'bin': {
            const a = calc(n.a, params);
            const b = calc(n.b, params);
            return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : n.op === '/' ? a / b : NaN;
        }
        default:
            return NaN;
    }
}

/** Fill a rule sentence: {fast} becomes the setting, {a|b} picks the buy or sell wording. */
export function say(d: StrategyDef, c: StrategyConfig, text: string, side: Side): string {
    return text
        .replace(/\{([^{}|]+)\}/g, (all, e: string) => {
            if (e in c.params) return paramText(d, e, c.params[e]!);
            try {
                const v = calc(parseExpr(e), c.params);
                return v === v ? num(v) : all;
            } catch {
                return all;
            }
        })
        .replace(/\{([^{}|]*)\|([^{}|]*)\}/g, (_, a: string, b: string) => (side === 'long' ? a : b));
}

const flip = (s: Side): Side => (s === 'long' ? 'short' : 'long');

/** The sides really traded. */
export const sidesOf = (d: StrategyDef, c: StrategyConfig): Side[] => {
    const s = signalSides(d, c);
    return s === 'both' ? ['long', 'short'] : [c.anti ? flip(s) : s];
};

/** The signal that leads to a trade on `side`. An anti strategy buys on the original's sell signal. */
export const signalOf = (c: StrategyConfig, side: Side): Side => (c.anti ? flip(side) : side);

/** "Anti Kumo Breakout" when the signals are traded the other way round. */
export const titleOf = (d: StrategyDef, anti: boolean): string => `${anti ? 'Anti ' : ''}${d.name}`;

/** A fixed target is in use. Without one, the exact opposite trade has no stop-loss. */
export const hasTarget = (d: StrategyDef, c: StrategyConfig): boolean => d.target.type !== 'none' && c.targetX > 0;

export function entryRules(d: StrategyDef, c: StrategyConfig, side: Side): string[] {
    const signal = signalOf(c, side);
    const out = d.rules.map((r) => say(d, c, r, signal));
    const f = c.filters;
    const up = signal === 'long';
    if (f.trend > 0) out.push(`Extra filter: price is ${up ? 'above' : 'below'} EMA ${f.trend}`);
    if (f.adxMin > 0) out.push(`Extra filter: ADX(14) is at least ${num(f.adxMin)}`);
    if (f.volX > 0) out.push(`Extra filter: volume is at least ${num(f.volX)}× its 20-candle average`);
    if (f.atrLo > 0 || f.atrHi < 100) out.push(`Extra filter: ATR ranks between ${num(f.atrLo)}% and ${num(f.atrHi)}% of the last 200 candles`);
    if (f.maxCandle > 0) out.push(`Extra filter: the signal candle is no larger than ${num(f.maxCandle)} ATR`);
    out.push(`The next candle opens between ${clock(c.start)} and ${clock(c.end)} IST. The trade ${side === 'long' ? 'buys' : 'sells'} at that open`);
    return out;
}

/** Where the strategy as written puts its stop, for a buy or a sell signal. */
function writtenStop(d: StrategyDef, c: StrategyConfig, signal: Side): string {
    if (d.stop.type === 'atr') return `${num(c.stopX)} × ATR(${c.atrLen}) ${signal === 'long' ? 'below' : 'above'} the entry price`;
    const what = say(d, c, d.stop.what ?? 'the level', signal);
    return c.stopX > 0 ? `${num(c.stopX)} × ATR(${c.atrLen}) beyond ${what}` : `At ${what}`;
}

/** Where the strategy as written puts its target. */
function writtenTarget(d: StrategyDef, c: StrategyConfig, signal: Side): string {
    if (d.target.type === 'rr') return `${num(c.targetX)} × the stop distance`;
    if (d.target.type === 'atr') return `${num(c.targetX)} × ATR(${c.atrLen}) from the entry price`;
    const what = say(d, c, d.target.what ?? 'the level', signal);
    return c.targetX === 1 ? `At ${what}` : `${num(c.targetX * 100)}% of the way to ${what}`;
}

const small = (s: string): string => s.replace(/^At /, 'at ');

export function stopText(d: StrategyDef, c: StrategyConfig, side: Side): string {
    const signal = signalOf(c, side);
    if (c.anti === 'swap') {
        if (!hasTarget(d, c)) return 'None. The original has no fixed target, so nothing limits the loss here until another exit rule closes the trade';
        const at = d.target.type === 'rr' ? `${num(c.targetX)} × its stop distance ${signal === 'long' ? 'above' : 'below'} the entry price` : small(writtenTarget(d, c, signal));
        return `Where the original has its target, ${at}`;
    }
    if (c.anti === 'same' && d.stop.type === 'level') return `As far from the entry price as the original’s stop, on the other side. The original’s stop is ${small(writtenStop(d, c, signal))}`;
    return writtenStop(d, c, side);
}

export function targetText(d: StrategyDef, c: StrategyConfig, side: Side): string {
    const signal = signalOf(c, side);
    if (c.anti === 'swap') return `Where the original has its stop-loss, ${small(writtenStop(d, c, signal))}`;
    if (!hasTarget(d, c)) return 'No fixed target. The trade ends on its exit rule, trailing stop or time limit';
    if (c.anti === 'same' && d.target.type === 'level') return `As far from the entry price as the original’s target, on the other side. The original’s target is ${small(writtenTarget(d, c, signal))}`;
    return writtenTarget(d, c, side);
}

/** Money risked against money aimed for. */
export function rrText(d: StrategyDef, c: StrategyConfig): string {
    const swap = c.anti === 'swap';
    if (!hasTarget(d, c)) return swap ? 'No stop-loss' : 'Open-ended';
    const ratio = (reward: number): string => `1 : ${num(swap ? 1 / reward : reward, 2)}`;
    if (d.target.type === 'rr') return ratio(c.targetX);
    if (d.target.type === 'atr' && d.stop.type === 'atr' && c.stopX > 0) return ratio(c.targetX / c.stopX);
    return d.target.type === 'level' && c.minReward > 0 ? `Varies (at ${swap ? 'most' : 'least'} ${ratio(c.minReward)})` : 'Varies';
}

/** With stop and target swapped, how many times the original's risk a stop-loss costs. Null when it varies. */
export function lossFactor(d: StrategyDef, c: StrategyConfig): number | null {
    if (c.anti !== 'swap' || !hasTarget(d, c)) return null;
    if (d.target.type === 'rr') return c.targetX;
    return d.target.type === 'atr' && d.stop.type === 'atr' && c.stopX > 0 ? c.targetX / c.stopX : null;
}

/** What the stop and target settings are called. When the two change places, so do their names. */
export function riskLabels(d: StrategyDef, c: StrategyConfig): { stopX: string; targetX: string; minReward: string; trailX: string; trailStart: string } {
    const t = d.target.type;
    if (c.anti !== 'swap') {
        return {
            stopX: d.stop.type === 'atr' ? 'Stop-loss, × ATR' : 'Room beyond the stop level, × ATR',
            targetX: t === 'rr' ? 'Target, × stop distance' : t === 'atr' ? 'Target, × ATR' : 'Target, share of the way (1 = all)',
            minReward: 'Skip if target is closer than, × stop',
            trailX: 'Trailing stop, × ATR',
            trailStart: 'Start trailing after profit of, × risk',
        };
    }
    return {
        stopX: d.stop.type === 'atr' ? 'Target, × ATR' : 'Target: room beyond the level, × ATR',
        targetX: t === 'rr' ? 'Stop-loss, × target distance' : t === 'atr' ? 'Stop-loss, × ATR' : 'Stop-loss, share of the way (1 = all)',
        minReward: 'Skip if stop-loss is closer than, × target',
        trailX: 'Original’s trailing stop, × ATR',
        trailStart: 'Start it once the original gains, × its risk',
    };
}

export interface ExitRule {
    label: string;
    text: string;
}

export function exitRules(d: StrategyDef, c: StrategyConfig, side: Side): ExitRule[] {
    const signal = signalOf(c, side);
    const swap = c.anti === 'swap';
    const out: ExitRule[] = [
        { label: 'Stop-loss', text: stopText(d, c, side) },
        { label: 'Target', text: targetText(d, c, side) },
        {
            label: swap ? 'Original’s trailing stop' : 'Trailing stop',
            text: !(c.trailX > 0)
                ? 'Not used'
                : swap
                  ? `Closes when the original is stopped out: ${num(c.trailX)} × ATR(${c.atrLen}) ${signal === 'long' ? 'below the highest' : 'above the lowest'} price so far${c.trailStart > 0 ? `, once the original gains ${num(c.trailStart)} × its first risk` : ''}. After a long run that is a loss here`
                  : `${num(c.trailX)} × ATR(${c.atrLen}) from the best price${c.trailStart > 0 ? `, once profit reaches ${num(c.trailStart)} × the first risk` : ''}. It moves on candle closes and never backwards`,
        },
    ];
    if (d.exit) out.push({ label: 'Exit signal', text: `${say(d, c, d.exit, signal)}${c.anti ? '. The original closes here too' : ''}` });
    out.push({
        label: 'Opposite signal',
        text: c.opp === 'reverse' && c.sides === 'both' && d.sides === 'both' ? 'Closes the trade and opens one the other way' : c.opp === 'ignore' || d.sides !== 'both' ? 'Ignored while a trade is open' : 'Closes the trade',
    });
    if (c.limit > 0) out.push({ label: 'Time limit', text: `Closes after ${c.limit} candles` });
    out.push({ label: 'End of day', text: c.intraday ? `Closes by ${clock(c.exitBy)} IST, or on the day’s last candle if the exchange shuts first` : 'May stay open overnight' });
    out.push({ label: 'The idea is wrong when', text: c.anti ? 'Price keeps moving the way the original’s signal points.' : say(d, c, d.wrong, side) });
    return out;
}

// ── indicators ─────────────────────────────────────────────────────────────────────

const NAMES: Record<string, [name: string, purpose: string]> = {
    'ta.sma': ['SMA (simple average)', 'Shows the average price and the direction of the trend'],
    'ta.ema': ['EMA (exponential average)', 'Follows the trend and reacts faster to recent candles than a simple average'],
    'ta.hma': ['Hull average', 'Follows price closely with very little delay'],
    'ta.rsi': ['RSI', 'Measures how strong recent gains are compared with losses, from 0 to 100'],
    'ta.macd': ['MACD', 'Compares two averages to show whether momentum is building or fading'],
    'ta.bb': ['Bollinger Bands', 'Marks how far price normally strays from its average'],
    'ta.kc': ['Keltner Channel', 'Marks the normal range around an average, measured with true range'],
    'ta.supertrend': ['Supertrend', 'Shows trend direction with an ATR-based line that price has to cross to flip'],
    'ta.dmi': ['ADX and DI', 'ADX measures trend strength; +DI and −DI show which side is stronger'],
    'ta.sar': ['Parabolic SAR', 'Trails price and flips side when a trend ends'],
    'ta.stoch': ['Stochastic', 'Shows where the value sits inside its recent range'],
    'ta.wpr': ['Williams %R', 'Shows how close price is to the top or bottom of its range'],
    'ta.mfi': ['Money Flow Index', 'An RSI that also counts volume'],
    'ta.vwap': ['VWAP with bands', 'The volume-weighted average price, with bands for how far price has strayed'],
    'ta.linreg': ['Linear regression', 'Fits a straight line through recent prices'],
    'ta.correlation': ['Correlation', 'Measures how closely two series move together'],
    'ta.stdev': ['Standard deviation', 'Measures how spread out recent values are'],
    'ta.percentrank': ['Percent rank', 'Compares the current value with its own history'],
    'ta.roc': ['Rate of change', 'Measures how fast price is moving, in percent'],
    'ta.pivothigh': ['Swing highs and lows', 'Finds confirmed turning points in price'],
    'ta.pivotlow': ['Swing highs and lows', 'Finds confirmed turning points in price'],
    'ta.highest': ['Range high and low', 'Marks the highest and lowest values of a period'],
    'ta.lowest': ['Range high and low', 'Marks the highest and lowest values of a period'],
    'ta.highestbars': ['Candles since high or low', 'Counts how long ago the extreme was made'],
    'ta.lowestbars': ['Candles since high or low', 'Counts how long ago the extreme was made'],
};

export interface IndicatorInfo {
    name: string;
    settings: string;
    purpose: string;
}

/** Every indicator the rules use, with the settings in force. Read from the rules themselves. */
export function indicators(d: StrategyDef, c: StrategyConfig): IndicatorInfo[] {
    const seen = new Map<string, { settings: Set<string>; purpose: string }>();
    const add = (name: string, settings: string, purpose: string): void => {
        const e = seen.get(name) ?? { settings: new Set<string>(), purpose };
        if (settings) e.settings.add(settings);
        seen.set(name, e);
    };
    const params = { ...c.params, atrLen: c.atrLen };
    for (const st of parseProgram(d.code)) {
        if (!st.expr) continue;
        walk(st.expr, (n, parents) => {
            const outer = parents.find((p): p is Extract<Node, { k: 'call' }> => p.k === 'call' && (p.name === 'htf' || p.name === 'pair'));
            let where = '';
            if (outer) {
                const t = outer.args[0]!;
                where = outer.name === 'pair' ? ' on the second market' : t.k === 'str' ? ' on daily candles' : ` on ${paramText(d, t.k === 'id' ? t.name : '', calc(t, params))} candles`;
            }
            if (n.k === 'id') {
                if (n.name === 'vwap') add('VWAP', 'Restarts every day', 'The average price of the day, weighted by volume');
                if (n.name === 'ta.obv') add('On-balance volume', '', 'Adds volume on rising candles and subtracts it on falling ones');
                if (n.name === 'volume' && !outer) add('Volume', '', 'Shows how much was traded');
                if (outer?.name === 'htf' && outer.args[0]!.k === 'str' && ['high', 'low', 'close'].includes(n.name) && parents.length === 1) {
                    add('Previous day levels', n.name === 'close' ? 'Close' : n.name === 'high' ? 'High' : 'Low', "Yesterday's prices, watched by many traders");
                }
                return;
            }
            if (n.k !== 'call') return;
            const vals = n.args.map((a) => calc(a, params)).filter((v) => v === v);
            const first = n.args[0];
            if ((n.name === 'ta.sma' || n.name === 'ta.ema') && first?.k === 'id' && first.name === 'volume') {
                add('Average volume', String(vals[0]), 'Shows what a normal amount of volume is');
                return;
            }
            const lib = LIB[n.name];
            if (lib) {
                const shown = n.name.startsWith('f_win') ? n.args.map((a) => (a.k === 'id' && a.name in c.params ? clock(c.params[a.name]!) : '')).filter(Boolean).join(' to ') : vals.map((v) => num(v)).join(', ');
                add(lib.label.replace(/ (high|low)$/, ' range'), shown + where, lib.purpose);
                return;
            }
            if (n.name === 'ta.atr') {
                add('ATR', `${num(vals[0] ?? 14)}${where}`, 'Measures how far price normally moves in one candle');
                return;
            }
            const hit = NAMES[n.name];
            if (hit) add(hit[0], vals.length ? vals.map((v) => num(v)).join(', ') + where : where.trim(), hit[1]);
        });
    }
    add('ATR', String(c.atrLen), `Measures how far price normally moves in one candle. Sets the ${c.anti === 'swap' ? 'target' : 'stop'} distance here`);
    return [...seen].map(([name, e]) => ({ name, settings: [...e.settings].join('; '), purpose: e.purpose }));
}

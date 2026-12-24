/**
 * Market conditions, read from the last CLOSED hourly candle (or the strategy's own timeframe
 * when that is longer), so a trade is labelled with what was known when it was opened.
 */
import { atr, dmi, ema, percentrank, sma } from './indicators';
import type { DataContext } from './lang';
import type { Trade } from './engine';

export type RegimeId = 'up' | 'down' | 'side' | 'hiVol' | 'loVol' | 'volUp' | 'volDn';

export const REGIMES: Record<RegimeId, { label: string; how: string }> = {
    up: { label: 'Strong uptrend', how: 'ADX above 22, +DI above −DI and the 20 EMA above the 50 EMA' },
    down: { label: 'Strong downtrend', how: 'ADX above 22, −DI above +DI and the 20 EMA below the 50 EMA' },
    side: { label: 'Sideways', how: 'Neither trend test passes' },
    hiVol: { label: 'High volatility', how: 'ATR as % of price in the top 30% of the last 300 candles' },
    loVol: { label: 'Low volatility', how: 'ATR as % of price in the bottom 30% of the last 300 candles' },
    volUp: { label: 'Volume expansion', how: 'Volume of the last 6 candles at least 1.3× its 120-candle average' },
    volDn: { label: 'Low volume', how: 'Volume of the last 6 candles at most 0.7× its 120-candle average' },
};
export const REGIME_IDS = Object.keys(REGIMES) as RegimeId[];

export interface RegimeTrack {
    /** 1 up, -1 down, 0 sideways. */
    trend: Int8Array;
    /** 1 high, -1 low, 0 normal. */
    vol: Int8Array;
    /** 1 expansion, -1 low, 0 normal. */
    flow: Int8Array;
}

const cache = new WeakMap<DataContext, RegimeTrack>();

export function regimes(ctx: DataContext): RegimeTrack {
    const hit = cache.get(ctx);
    if (hit) return hit;
    const up = ctx.bars.tf < 60;
    const src = up ? ctx.higher(60) : null;
    const b = src ? src.ctx.bars : ctx.bars;
    const [p, m, adx] = dmi(b, 14, 14);
    const f = ema(b.close, 20);
    const s = ema(b.close, 50);
    const a = atr(b, 14);
    for (let i = 0; i < b.n; i++) a[i] = a[i]! / b.close[i]!;
    const rank = percentrank(a, 300);
    const v1 = sma(b.volume, 6);
    const v2 = sma(b.volume, 120);
    const n = ctx.n;
    const out: RegimeTrack = { trend: new Int8Array(n), vol: new Int8Array(n), flow: new Int8Array(n) };
    for (let i = 0; i < n; i++) {
        const j = src ? src.map[i]! : i;
        if (j < 0) continue;
        out.trend[i] = adx[j]! > 22 ? (p[j]! > m[j]! && f[j]! > s[j]! ? 1 : m[j]! > p[j]! && f[j]! < s[j]! ? -1 : 0) : 0;
        out.vol[i] = rank[j]! >= 70 ? 1 : rank[j]! <= 30 ? -1 : 0;
        const q = v1[j]! / v2[j]!;
        out.flow[i] = q >= 1.3 ? 1 : q <= 0.7 ? -1 : 0;
    }
    cache.set(ctx, out);
    return out;
}

/** The conditions in force on candle `i`. */
export function regimeAt(t: RegimeTrack, i: number): RegimeId[] {
    const out: RegimeId[] = [t.trend[i] === 1 ? 'up' : t.trend[i] === -1 ? 'down' : 'side'];
    if (t.vol[i] === 1) out.push('hiVol');
    if (t.vol[i] === -1) out.push('loVol');
    if (t.flow[i] === 1) out.push('volUp');
    if (t.flow[i] === -1) out.push('volDn');
    return out;
}

export interface RegimeStat {
    trades: number;
    net: number;
    winRate: number;
    expectancyR: number;
    profitFactor: number;
}

/** Fewer trades than this in one kind of market say little. */
export const LEAST = 15;
/** Made money in this kind of market, both in total and on the average trade. */
export const worked = (g: RegimeStat | undefined): boolean => !!g && g.trades >= LEAST && g.net > 0 && g.expectancyR > 0;

export function byRegime(t: RegimeTrack, trades: readonly Trade[]): Record<RegimeId, RegimeStat> {
    const acc = Object.fromEntries(REGIME_IDS.map((id) => [id, { n: 0, w: 0, gp: 0, gl: 0, r: 0 }])) as Record<RegimeId, { n: number; w: number; gp: number; gl: number; r: number }>;
    for (const tr of trades) {
        for (const id of regimeAt(t, tr.signalIdx)) {
            const a = acc[id];
            a.n++;
            a.r += tr.r;
            if (tr.net > 0) {
                a.w++;
                a.gp += tr.net;
            } else a.gl -= tr.net;
        }
    }
    return Object.fromEntries(
        REGIME_IDS.map((id) => {
            const a = acc[id];
            return [id, { trades: a.n, net: a.gp - a.gl, winRate: a.n ? (a.w / a.n) * 100 : 0, expectancyR: a.n ? a.r / a.n : 0, profitFactor: a.gl > 0 ? a.gp / a.gl : a.gp > 0 ? Infinity : 0 }];
        }),
    ) as Record<RegimeId, RegimeStat>;
}

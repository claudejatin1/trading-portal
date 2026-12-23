/** Performance numbers for a stretch of a backtest. */
import { DAY, tradingDay, type Bars } from './bars';
import type { SimResult, Trade } from './engine';

export interface Stats {
    /** Money. */
    net: number;
    /** % of the capital at the start of the stretch. */
    netPct: number;
    grossProfit: number;
    grossLoss: number;
    profitFactor: number;
    trades: number;
    wins: number;
    losses: number;
    winRate: number;
    avgWin: number;
    avgLoss: number;
    /** Average net result per trade, in money and as a multiple of the money risked. */
    expectancy: number;
    expectancyR: number;
    maxDD: number;
    maxDDPct: number;
    sharpe: number;
    sortino: number;
    /** Average result divided by its uncertainty. Above 2 is unlikely to be luck alone. */
    tStat: number;
    avgBars: number;
    avgHoldMs: number;
    maxWins: number;
    maxLosses: number;
    longs: number;
    longNet: number;
    shorts: number;
    shortNet: number;
    costs: number;
    /** Share of candles with a position open, %. */
    exposure: number;
    /** What simply holding the instrument returned over the same stretch, %. */
    holdPct: number;
    from: number;
    to: number;
    days: number;
}

/** Statistics for candles `a`..`z` (exclusive) of a finished run. Trades belong to the stretch they were opened in. */
export function computeStats(b: Bars, sim: SimResult, capital: number, daysPerYear: number, a = sim.from, z = sim.to): Stats {
    const eq = sim.equity;
    const at = (i: number): number => (i < sim.from ? capital : eq[Math.min(i, sim.to - 1) - sim.from]!);
    const startEq = a > sim.from ? at(a - 1) : capital;

    const list: Trade[] = [];
    for (const t of sim.trades) if (t.entryIdx >= a && t.entryIdx < z) list.push(t);

    let gp = 0;
    let gl = 0;
    let wins = 0;
    let losses = 0;
    let sumR = 0;
    let costs = 0;
    let held = 0;
    let holdMs = 0;
    let cw = 0;
    let cl = 0;
    let maxWins = 0;
    let maxLosses = 0;
    let longs = 0;
    let longNet = 0;
    let shortNet = 0;
    for (const t of list) {
        if (t.net > 0) {
            gp += t.net;
            wins++;
            maxWins = Math.max(maxWins, ++cw);
            cl = 0;
        } else {
            gl -= t.net;
            losses++;
            maxLosses = Math.max(maxLosses, ++cl);
            cw = 0;
        }
        sumR += t.r;
        costs += t.costs;
        held += Math.max(1, t.bars);
        holdMs += t.exitTime - t.entryTime;
        if (t.side > 0) {
            longs++;
            longNet += t.net;
        } else shortNet += t.net;
    }
    const n = list.length;
    const meanR = n ? sumR / n : 0;
    let varR = 0;
    for (const t of list) varR += (t.r - meanR) ** 2;
    const sdR = n > 1 ? Math.sqrt(varR / (n - 1)) : 0;

    // Drawdown and daily returns come from the marked-to-market curve, so open losses count.
    let peak = startEq;
    let maxDD = 0;
    let maxDDPct = 0;
    const daily: number[] = [];
    let dayStart = startEq;
    for (let i = a; i < z; i++) {
        const v = at(i);
        if (v > peak) peak = v;
        const dd = peak - v;
        if (dd > maxDD) maxDD = dd;
        if (peak > 0 && dd / peak > maxDDPct) maxDDPct = dd / peak;
        if (i === z - 1 || tradingDay(b.time[i + 1]!) !== tradingDay(b.time[i]!)) {
            daily.push(dayStart > 0 ? v / dayStart - 1 : 0);
            dayStart = v;
        }
    }
    const days = daily.length;
    const mean = days ? daily.reduce((x, y) => x + y, 0) / days : 0;
    let v2 = 0;
    let d2 = 0;
    for (const r of daily) {
        v2 += (r - mean) ** 2;
        if (r < 0) d2 += r * r;
    }
    const sd = days > 1 ? Math.sqrt(v2 / (days - 1)) : 0;
    const dd = days ? Math.sqrt(d2 / days) : 0;
    const enough = days >= 20 && n >= 5;
    const net = gp - gl;
    return {
        net,
        netPct: startEq > 0 ? (net / startEq) * 100 : 0,
        grossProfit: gp,
        grossLoss: gl,
        profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : 0,
        trades: n,
        wins,
        losses,
        winRate: n ? (wins / n) * 100 : 0,
        avgWin: wins ? gp / wins : 0,
        avgLoss: losses ? -gl / losses : 0,
        expectancy: n ? net / n : 0,
        expectancyR: meanR,
        maxDD,
        maxDDPct: maxDDPct * 100,
        sharpe: enough && sd > 0 ? (mean / sd) * Math.sqrt(daysPerYear) : NaN,
        sortino: enough && dd > 0 ? (mean / dd) * Math.sqrt(daysPerYear) : NaN,
        tStat: sdR > 0 ? (meanR / sdR) * Math.sqrt(n) : 0,
        avgBars: n ? held / n : 0,
        avgHoldMs: n ? holdMs / n : 0,
        maxWins,
        maxLosses,
        longs,
        longNet,
        shorts: n - longs,
        shortNet,
        costs,
        exposure: z > a ? Math.min(100, (held / (z - a)) * 100) : 0,
        holdPct: z > a && b.open[a]! > 0 ? (b.close[z - 1]! / b.open[a]! - 1) * 100 : 0,
        from: b.time[a] ?? 0,
        to: b.time[z - 1] ?? 0,
        days: z > a ? (b.time[z - 1]! - b.time[a]!) / DAY : 0,
    };
}

export interface MonthReturn {
    year: number;
    /** 0 = January. */
    month: number;
    pct: number;
}

/** Return for each calendar month (IST). */
export function monthly(b: Bars, sim: SimResult, capital: number): MonthReturn[] {
    const out: MonthReturn[] = [];
    let key = -1;
    let start = capital;
    let last = capital;
    for (let i = sim.from; i < sim.to; i++) {
        const d = new Date(b.time[i]! + 330 * 60_000);
        const k = d.getUTCFullYear() * 12 + d.getUTCMonth();
        if (k !== key) {
            if (key >= 0) out.push({ year: Math.floor(key / 12), month: key % 12, pct: start > 0 ? (last / start - 1) * 100 : 0 });
            key = k;
            start = last;
        }
        last = sim.equity[i - sim.from]!;
    }
    if (key >= 0) out.push({ year: Math.floor(key / 12), month: key % 12, pct: start > 0 ? (last / start - 1) * 100 : 0 });
    return out;
}

/** Thin a curve to at most `max` points, always keeping peaks and troughs. */
export function thin(b: Bars, sim: SimResult, max = 600): { t: number[]; v: number[] } {
    const n = sim.to - sim.from;
    const t: number[] = [];
    const v: number[] = [];
    if (n <= max) {
        for (let i = 0; i < n; i++) {
            t.push(b.time[sim.from + i]!);
            v.push(sim.equity[i]!);
        }
        return { t, v };
    }
    const size = n / (max / 2);
    for (let k = 0; k < max / 2; k++) {
        const a = Math.floor(k * size);
        const z = Math.min(n, Math.floor((k + 1) * size));
        let lo = a;
        let hi = a;
        for (let i = a; i < z; i++) {
            if (sim.equity[i]! < sim.equity[lo]!) lo = i;
            if (sim.equity[i]! > sim.equity[hi]!) hi = i;
        }
        for (const i of lo < hi ? [lo, hi] : [hi, lo]) {
            t.push(b.time[sim.from + i]!);
            v.push(sim.equity[i]!);
        }
    }
    t.push(b.time[sim.to - 1]!);
    v.push(sim.equity[n - 1]!);
    return { t, v };
}

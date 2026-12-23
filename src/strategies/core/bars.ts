/**
 * Candles in columns, plus everything about time: IST clock, trading days, resampling, gaps.
 *
 * All times are epoch ms (UTC) of each candle's OPEN. IST is UTC+05:30 all year.
 * A "trading day" runs 05:30 IST to 05:30 IST (one UTC day). That is the daily candle of a
 * 24/7 crypto exchange, and it also holds exactly one NSE, currency or MCX session.
 */

export const MIN = 60_000;
export const DAY = 86_400_000;
const IST_MIN = 330;

export interface Row {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
}

export interface Bars {
    n: number;
    /** Candle length in minutes. */
    tf: number;
    time: Float64Array;
    open: Float64Array;
    high: Float64Array;
    low: Float64Array;
    close: Float64Array;
    volume: Float64Array;
}

/** Minutes after midnight in India (0 to 1439). */
export const istMinute = (ms: number): number => (((Math.floor(ms / MIN) + IST_MIN) % 1440) + 1440) % 1440;
/** Number of the trading day (05:30 IST to 05:30 IST). */
export const tradingDay = (ms: number): number => Math.floor(ms / DAY);
/** Day of week in India, 0 = Sunday. */
export const istDow = (ms: number): number => (((Math.floor((ms / MIN + IST_MIN) / 1440) + 4) % 7) + 7) % 7;

export function fromRows(rows: readonly Row[], tf: number): Bars {
    const n = rows.length;
    const b: Bars = {
        n,
        tf,
        time: new Float64Array(n),
        open: new Float64Array(n),
        high: new Float64Array(n),
        low: new Float64Array(n),
        close: new Float64Array(n),
        volume: new Float64Array(n),
    };
    for (let i = 0; i < n; i++) {
        const r = rows[i]!;
        b.time[i] = r.time;
        b.open[i] = r.open;
        b.high[i] = r.high;
        b.low[i] = r.low;
        b.close[i] = r.close;
        b.volume[i] = r.volume ?? 0;
    }
    return b;
}

export function toRows(b: Bars, from = 0, to = b.n): Row[] {
    const out: Row[] = [];
    for (let i = from; i < to; i++) {
        out.push({ time: b.time[i]!, open: b.open[i]!, high: b.high[i]!, low: b.low[i]!, close: b.close[i]!, volume: b.volume[i]! });
    }
    return out;
}

/** First index whose time is >= `ms`. */
export function lowerBound(time: Float64Array, ms: number): number {
    let lo = 0;
    let hi = time.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (time[mid]! < ms) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/**
 * Open time of the `tf`-minute candle that holds `ms`.
 * `openMin` (minutes after midnight IST) lines candles up with an exchange's opening bell, so an
 * NSE hourly candle starts at 09:15. Without it candles sit on the UTC clock, as on Delta.
 */
export function bucketStart(ms: number, tf: number, openMin: number | null): number {
    if (tf >= 10080) {
        // Weeks start on Monday. Day 0 (1 Jan 1970) was a Thursday, so day 4 was a Monday.
        const d = tradingDay(ms);
        return (Math.floor((d - 4) / 7) * 7 + 4) * DAY;
    }
    if (tf >= 1440) return tradingDay(ms) * DAY;
    const step = tf * MIN;
    if (openMin == null) return Math.floor(ms / step) * step;
    const base = tradingDay(ms) * DAY + (openMin - IST_MIN) * MIN;
    return base + Math.floor((ms - base) / step) * step;
}

/**
 * Build larger candles from smaller ones. Only real candles are used: nothing is filled in.
 * `dropPartial` removes a last candle that the data ends in the middle of.
 */
export function resample(b: Bars, tf: number, openMin: number | null, dropPartial = false): Bars {
    if (tf === b.tf) return b;
    if (tf < b.tf) throw new Error(`Can't build ${tf}-minute candles from ${b.tf}-minute data`);
    const rows: Row[] = [];
    let cur: Row | null = null;
    let lastOpen = 0;
    for (let i = 0; i < b.n; i++) {
        const t = bucketStart(b.time[i]!, tf, openMin);
        if (!cur || t !== cur.time) {
            if (cur) rows.push(cur);
            cur = { time: t, open: b.open[i]!, high: b.high[i]!, low: b.low[i]!, close: b.close[i]!, volume: b.volume[i]! };
        } else {
            if (b.high[i]! > cur.high) cur.high = b.high[i]!;
            if (b.low[i]! < cur.low) cur.low = b.low[i]!;
            cur.close = b.close[i]!;
            cur.volume! += b.volume[i]!;
        }
        lastOpen = b.time[i]!;
    }
    if (cur && !(dropPartial && lastOpen + b.tf * MIN < cur.time + tf * MIN)) rows.push(cur);
    return fromRows(rows, tf);
}

export interface Quality {
    bars: number;
    /** Candles the exchange's hours call for between the first and last candle. */
    expected: number;
    /** 0 to 100. */
    completePct: number;
    /** Longest run of missing candles inside trading hours. */
    longestGap: number;
    gaps: number;
    /** Weekdays with no candle at all (exchange holidays, or missing data). */
    emptyDays: number;
    first: number;
    last: number;
}

/**
 * How complete a dataset is. For an exchange with fixed hours, only days that have some data count
 * toward missing candles; days with none are reported separately because they may be holidays.
 */
export function quality(b: Bars, hoursOn: ((ms: number) => { open: number; close: number }) | null): Quality {
    const step = b.tf * MIN;
    const out: Quality = { bars: b.n, expected: 0, completePct: 0, longestGap: 0, gaps: 0, emptyDays: 0, first: b.time[0] ?? 0, last: b.time[b.n - 1] ?? 0 };
    if (!b.n) return out;
    if (!hoursOn) {
        out.expected = Math.round((out.last - out.first) / step) + 1;
        for (let i = 1; i < b.n; i++) {
            const missing = Math.round((b.time[i]! - b.time[i - 1]!) / step) - 1;
            if (missing > 0) {
                out.gaps++;
                out.longestGap = Math.max(out.longestGap, missing);
            }
        }
    } else {
        const days = new Map<number, number>();
        for (let i = 0; i < b.n; i++) {
            const d = tradingDay(b.time[i]!);
            days.set(d, (days.get(d) ?? 0) + 1);
            if (i && tradingDay(b.time[i - 1]!) === d) {
                const missing = Math.round((b.time[i]! - b.time[i - 1]!) / step) - 1;
                if (missing > 0) {
                    out.gaps++;
                    out.longestGap = Math.max(out.longestGap, missing);
                }
            }
        }
        const lastDay = tradingDay(out.last);
        for (let d = tradingDay(out.first); d <= lastDay; d++) {
            const h = hoursOn(d * DAY + 12 * 3_600_000);
            const have = days.get(d) ?? 0;
            const dow = istDow(d * DAY + 3 * 3_600_000);
            if (!have) {
                if (dow >= 1 && dow <= 5) out.emptyDays++;
                continue;
            }
            out.expected += Math.ceil((h.close - h.open) / b.tf);
        }
    }
    out.completePct = out.expected ? Math.min(100, (b.n / out.expected) * 100) : 0;
    return out;
}

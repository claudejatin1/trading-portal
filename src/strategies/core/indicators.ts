/**
 * Indicator maths over whole columns. Every function follows Pine Script's own definition
 * (same seeds, same handling of missing values), so a rule tested here and the same rule
 * exported to TradingView read the same numbers.
 */
import { tradingDay, type Bars } from './bars';

type A = Float64Array;
const nan = (n: number): A => new Float64Array(n).fill(NaN);

/** Mean of the last `len` known values. */
export function sma(x: A, len: number): A {
    const n = x.length;
    const out = nan(n);
    const ring = new Float64Array(len);
    let k = 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const v = x[i]!;
        if (v === v) {
            const slot = k % len;
            if (k >= len) sum -= ring[slot]!;
            ring[slot] = v;
            sum += v;
            k++;
            // Re-add from scratch now and then so rounding never builds up.
            if (k % 4096 === 0 && k >= len) {
                sum = 0;
                for (let j = 0; j < len; j++) sum += ring[j]!;
            }
        }
        if (k >= len) out[i] = sum / len;
    }
    return out;
}

function smooth(x: A, len: number, alpha: number): A {
    const n = x.length;
    const out = nan(n);
    let k = 0;
    let acc = 0;
    for (let i = 0; i < n; i++) {
        const v = x[i]!;
        if (v !== v) continue;
        if (k < len) {
            acc += v;
            if (++k === len) out[i] = acc /= len;
        } else {
            acc = v * alpha + acc * (1 - alpha);
            out[i] = acc;
        }
    }
    return out;
}
export const ema = (x: A, len: number): A => smooth(x, len, 2 / (len + 1));
export const rma = (x: A, len: number): A => smooth(x, len, 1 / len);

export function wma(x: A, len: number): A {
    const n = x.length;
    const out = nan(n);
    const norm = (len * (len + 1)) / 2;
    let run = 0;
    for (let i = 0; i < n; i++) {
        run = x[i]! === x[i]! ? run + 1 : 0;
        if (run < len) continue;
        let s = 0;
        for (let j = 0; j < len; j++) s += x[i - j]! * (len - j);
        out[i] = s / norm;
    }
    return out;
}

export function hma(x: A, len: number): A {
    const a = wma(x, Math.floor(len / 2));
    const b = wma(x, len);
    const raw = new Float64Array(x.length);
    for (let i = 0; i < raw.length; i++) raw[i] = 2 * a[i]! - b[i]!;
    return wma(raw, Math.floor(Math.sqrt(len)));
}

export function vwma(x: A, vol: A, len: number): A {
    const pv = new Float64Array(x.length);
    for (let i = 0; i < pv.length; i++) pv[i] = x[i]! * vol[i]!;
    const a = sma(pv, len);
    const b = sma(vol, len);
    for (let i = 0; i < a.length; i++) a[i] = a[i]! / b[i]!;
    return a;
}

/** Calls `fn(window, i)` with the last `len` known values, oldest first. */
function rolling(x: A, len: number, fn: (w: A, i: number) => number): A {
    const n = x.length;
    const out = nan(n);
    // Values are written twice so a full window is always one contiguous view.
    const buf = new Float64Array(len * 2);
    let k = 0;
    for (let i = 0; i < n; i++) {
        const v = x[i]!;
        if (v === v) {
            const slot = k % len;
            buf[slot] = v;
            buf[slot + len] = v;
            k++;
        }
        if (k >= len) out[i] = fn(buf.subarray(k % len, (k % len) + len), i);
    }
    return out;
}

export const stdev = (x: A, len: number): A =>
    rolling(x, len, (w) => {
        let s = 0;
        for (let j = 0; j < len; j++) s += w[j]!;
        const m = s / len;
        let q = 0;
        for (let j = 0; j < len; j++) q += (w[j]! - m) * (w[j]! - m);
        return Math.sqrt(q / len);
    });

export const median = (x: A, len: number): A =>
    rolling(x, len, (w) => {
        const s = Float64Array.from(w).sort();
        const mid = Math.floor(len / 2);
        return len % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
    });

export function cci(x: A, len: number): A {
    return rolling(x, len, (w, i) => {
        let s = 0;
        for (let j = 0; j < len; j++) s += w[j]!;
        const m = s / len;
        let d = 0;
        for (let j = 0; j < len; j++) d += Math.abs(w[j]! - m);
        d /= len;
        return d === 0 ? 0 : (x[i]! - m) / (0.015 * d);
    });
}

export function linreg(x: A, len: number, offset: number): A {
    const sx = (len * (len - 1)) / 2;
    const sxx = ((len - 1) * len * (2 * len - 1)) / 6;
    const den = len * sxx - sx * sx;
    return rolling(x, len, (w) => {
        let sy = 0;
        let sxy = 0;
        for (let j = 0; j < len; j++) {
            sy += w[j]!;
            sxy += j * w[j]!;
        }
        const slope = (len * sxy - sx * sy) / den;
        return (sy - slope * sx) / len + slope * (len - 1 - offset);
    });
}

export function correlation(x: A, y: A, len: number): A {
    const n = x.length;
    const out = nan(n);
    let run = 0;
    for (let i = 0; i < n; i++) {
        run = x[i]! === x[i]! && y[i]! === y[i]! ? run + 1 : 0;
        if (run < len) continue;
        let mx = 0;
        let my = 0;
        for (let j = i - len + 1; j <= i; j++) {
            mx += x[j]!;
            my += y[j]!;
        }
        mx /= len;
        my /= len;
        let a = 0;
        let b = 0;
        let c = 0;
        for (let j = i - len + 1; j <= i; j++) {
            const dx = x[j]! - mx;
            const dy = y[j]! - my;
            a += dx * dy;
            b += dx * dx;
            c += dy * dy;
        }
        out[i] = b > 0 && c > 0 ? a / Math.sqrt(b * c) : 0;
    }
    return out;
}

/** Share of the previous `len` values at or below the current one, 0 to 100. */
export function percentrank(x: A, len: number): A {
    const n = x.length;
    const out = nan(n);
    for (let i = len; i < n; i++) {
        const v = x[i]!;
        let c = 0;
        if (v === v) for (let j = i - len; j < i; j++) if (x[j]! <= v) c++;
        out[i] = (c / len) * 100;
    }
    return out;
}

/** Highest (`dir` 1) or lowest (`dir` -1) of the last `len` known values, or its bar offset. */
function extreme(x: A, len: number, dir: 1 | -1, offset: boolean): A {
    const n = x.length;
    const out = nan(n);
    const qi = new Int32Array(n);
    const qs = new Int32Array(n);
    let head = 0;
    let tail = 0;
    let k = 0;
    for (let i = 0; i < n; i++) {
        const v = x[i]!;
        if (v === v) {
            // Equal values: the newest bar wins.
            while (tail > head && dir * x[qi[tail - 1]!]! <= dir * v) tail--;
            qi[tail] = i;
            qs[tail++] = k++;
            while (qs[head]! <= k - 1 - len) head++;
        }
        if (k >= len) out[i] = offset ? qi[head]! - i : x[qi[head]!]!;
    }
    return out;
}
export const highest = (x: A, len: number): A => extreme(x, len, 1, false);
export const lowest = (x: A, len: number): A => extreme(x, len, -1, false);
export const highestbars = (x: A, len: number): A => extreme(x, len, 1, true);
export const lowestbars = (x: A, len: number): A => extreme(x, len, -1, true);

/** Swing high/low, reported on the bar that confirms it (`right` bars later). */
export function pivot(x: A, left: number, right: number, dir: 1 | -1): A {
    const n = x.length;
    const out = nan(n);
    for (let i = left + right; i < n; i++) {
        const c = i - right;
        const p = x[c]!;
        if (p !== p) continue;
        let ok = true;
        for (let j = i - left - right; ok && j <= i; j++) {
            if (j === c) continue;
            const v = x[j]!;
            if (dir * v > dir * p || (j > c && v === p)) ok = false;
        }
        if (ok) out[i] = p;
    }
    return out;
}

/** True range; the first bar reads high minus low when `first` is set, else na. */
export function tr(b: Bars, first: boolean): A {
    const out = new Float64Array(b.n);
    for (let i = 0; i < b.n; i++) {
        const r = b.high[i]! - b.low[i]!;
        if (!i) out[i] = first ? r : NaN;
        else {
            const c = b.close[i - 1]!;
            out[i] = Math.max(r, Math.abs(b.high[i]! - c), Math.abs(b.low[i]! - c));
        }
    }
    return out;
}
export const atr = (b: Bars, len: number): A => rma(tr(b, true), len);

export function rsi(x: A, len: number): A {
    const n = x.length;
    const up = nan(n);
    const dn = nan(n);
    for (let i = 1; i < n; i++) {
        const d = x[i]! - x[i - 1]!;
        if (d !== d) continue;
        up[i] = d > 0 ? d : 0;
        dn[i] = d < 0 ? -d : 0;
    }
    const g = rma(up, len);
    const l = rma(dn, len);
    for (let i = 0; i < n; i++) g[i] = g[i]! !== g[i]! ? NaN : l[i] === 0 ? 100 : 100 - 100 / (1 + g[i]! / l[i]!);
    return g;
}

export function macd(x: A, fast: number, slow: number, sig: number): [A, A, A] {
    const f = ema(x, fast);
    const s = ema(x, slow);
    for (let i = 0; i < x.length; i++) f[i] = f[i]! - s[i]!;
    const g = ema(f, sig);
    const h = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) h[i] = f[i]! - g[i]!;
    return [f, g, h];
}

/** Middle line plus and minus `mult` times a width column. */
function bands(mid: A, width: A, mult: number): [A, A, A] {
    const u = new Float64Array(mid.length);
    const l = new Float64Array(mid.length);
    for (let i = 0; i < mid.length; i++) {
        u[i] = mid[i]! + mult * width[i]!;
        l[i] = mid[i]! - mult * width[i]!;
    }
    return [mid, u, l];
}
export const bb = (x: A, len: number, mult: number): [A, A, A] => bands(sma(x, len), stdev(x, len), mult);
export const kc = (b: Bars, x: A, len: number, mult: number): [A, A, A] => bands(ema(x, len), ema(tr(b, false), len), mult);

/** [line, direction]; direction -1 is an up trend, as in Pine. */
export function supertrend(b: Bars, factor: number, len: number): [A, A] {
    const n = b.n;
    const a = atr(b, len);
    const line = nan(n);
    const dir = new Float64Array(n).fill(1);
    let pu = NaN;
    let pl = NaN;
    let ps = NaN;
    for (let i = 0; i < n; i++) {
        const mid = (b.high[i]! + b.low[i]!) / 2;
        let u = mid + factor * a[i]!;
        let l = mid - factor * a[i]!;
        const pc = i ? b.close[i - 1]! : NaN;
        const zu = pu === pu ? pu : 0;
        const zl = pl === pl ? pl : 0;
        l = l > zl || pc < zl ? l : zl;
        u = u < zu || pc > zu ? u : zu;
        let d: number;
        if (!i || a[i - 1]! !== a[i - 1]!) d = 1;
        else if (ps === zu) d = b.close[i]! > u ? -1 : 1;
        else d = b.close[i]! < l ? 1 : -1;
        const s = d === -1 ? l : u;
        line[i] = s;
        dir[i] = d;
        pu = u;
        pl = l;
        ps = s;
    }
    return [line, dir];
}

/** [+DI, -DI, ADX] */
export function dmi(b: Bars, len: number, smoothing: number): [A, A, A] {
    const n = b.n;
    const p = nan(n);
    const m = nan(n);
    for (let i = 1; i < n; i++) {
        const up = b.high[i]! - b.high[i - 1]!;
        const dn = b.low[i - 1]! - b.low[i]!;
        p[i] = up > dn && up > 0 ? up : 0;
        m[i] = dn > up && dn > 0 ? dn : 0;
    }
    const t = rma(tr(b, false), len);
    const pd = rma(p, len);
    const md = rma(m, len);
    const dx = nan(n);
    for (let i = 0; i < n; i++) {
        if (t[i]! !== t[i]!) continue;
        pd[i] = t[i] ? (100 * pd[i]!) / t[i]! : 0;
        md[i] = t[i] ? (100 * md[i]!) / t[i]! : 0;
        const s = pd[i]! + md[i]!;
        dx[i] = s ? (100 * Math.abs(pd[i]! - md[i]!)) / s : 0;
    }
    return [pd, md, rma(dx, smoothing)];
}

export function sar(b: Bars, start: number, inc: number, max: number): A {
    const n = b.n;
    const out = nan(n);
    let res = NaN;
    let ext = NaN;
    let acc = NaN;
    let below = false;
    for (let i = 1; i < n; i++) {
        const h = b.high[i]!;
        const l = b.low[i]!;
        let first = false;
        if (i === 1) {
            below = b.close[1]! > b.close[0]!;
            ext = below ? h : l;
            res = below ? b.low[0]! : b.high[0]!;
            first = true;
            acc = start;
        }
        res += acc * (ext - res);
        if (below ? res > l : res < h) {
            first = true;
            below = !below;
            res = below ? Math.min(l, ext) : Math.max(h, ext);
            ext = below ? h : l;
            acc = start;
        }
        if (!first && (below ? h > ext : l < ext)) {
            ext = below ? h : l;
            acc = Math.min(acc + inc, max);
        }
        if (below) {
            res = Math.min(res, b.low[i - 1]!);
            if (i > 1) res = Math.min(res, b.low[i - 2]!);
        } else {
            res = Math.max(res, b.high[i - 1]!);
            if (i > 1) res = Math.max(res, b.high[i - 2]!);
        }
        out[i] = res;
    }
    return out;
}

export function stoch(x: A, hi: A, lo: A, len: number): A {
    const h = highest(hi, len);
    const l = lowest(lo, len);
    const out = nan(x.length);
    let prev = NaN;
    for (let i = 0; i < x.length; i++) {
        const r = h[i]! - l[i]!;
        const v = r ? (100 * (x[i]! - l[i]!)) / r : NaN;
        if (v === v) prev = v;
        out[i] = prev;
    }
    return out;
}

export function wpr(b: Bars, len: number): A {
    const h = highest(b.high, len);
    const l = lowest(b.low, len);
    for (let i = 0; i < b.n; i++) {
        const r = h[i]! - l[i]!;
        h[i] = r === 0 ? 0 : ((h[i]! - b.close[i]!) / r) * -100;
    }
    return h;
}

/** Sum of the last `len` known values. */
export function sum(x: A, len: number): A {
    const s = sma(x, len);
    for (let i = 0; i < s.length; i++) s[i] = s[i]! * len;
    return s;
}

export function mfi(x: A, vol: A, len: number): A {
    const n = x.length;
    const up = nan(n);
    const dn = nan(n);
    for (let i = 0; i < n; i++) {
        const d = i ? x[i]! - x[i - 1]! : NaN;
        up[i] = vol[i]! * (d <= 0 ? 0 : x[i]!);
        dn[i] = vol[i]! * (d >= 0 ? 0 : x[i]!);
    }
    const u = sum(up, len);
    const l = sum(dn, len);
    for (let i = 0; i < n; i++) u[i] = u[i]! !== u[i]! ? NaN : 100 - 100 / (1 + u[i]! / l[i]!);
    return u;
}

export function cmo(x: A, len: number): A {
    const n = x.length;
    const up = nan(n);
    const dn = nan(n);
    for (let i = 1; i < n; i++) {
        const m = x[i]! - x[i - 1]!;
        if (m !== m) continue;
        up[i] = m >= 0 ? m : 0;
        dn[i] = m >= 0 ? 0 : -m;
    }
    const u = sum(up, len);
    const d = sum(dn, len);
    for (let i = 0; i < n; i++) u[i] = (100 * (u[i]! - d[i]!)) / (u[i]! + d[i]!);
    return u;
}

export function tsi(x: A, short: number, long: number): A {
    const n = x.length;
    const pc = nan(n);
    const ab = nan(n);
    for (let i = 1; i < n; i++) {
        pc[i] = x[i]! - x[i - 1]!;
        ab[i] = Math.abs(pc[i]!);
    }
    const a = ema(ema(pc, long), short);
    const b = ema(ema(ab, long), short);
    for (let i = 0; i < n; i++) a[i] = a[i]! / b[i]!;
    return a;
}

export function change(x: A, len: number): A {
    const out = nan(x.length);
    for (let i = len; i < x.length; i++) out[i] = x[i]! - x[i - len]!;
    return out;
}
export function roc(x: A, len: number): A {
    const out = nan(x.length);
    for (let i = len; i < x.length; i++) out[i] = ((x[i]! - x[i - len]!) / x[i - len]!) * 100;
    return out;
}

export function obv(b: Bars): A {
    const out = nan(b.n);
    let v = 0;
    for (let i = 1; i < b.n; i++) {
        const d = b.close[i]! - b.close[i - 1]!;
        v += d > 0 ? b.volume[i]! : d < 0 ? -b.volume[i]! : 0;
        out[i] = v;
    }
    return out;
}

export function barssince(c: A): A {
    const out = nan(c.length);
    let last = -1;
    for (let i = 0; i < c.length; i++) {
        if (c[i]) last = i;
        if (last >= 0) out[i] = i - last;
    }
    return out;
}

export function valuewhen(c: A, x: A, occurrence: number): A {
    const out = nan(c.length);
    const hist: number[] = [];
    for (let i = 0; i < c.length; i++) {
        if (c[i]) hist.push(x[i]!);
        const k = hist.length - 1 - occurrence;
        if (k >= 0) out[i] = hist[k]!;
    }
    return out;
}

/** 1 where each of the last `len` steps moved in direction `dir`. */
export function moving(x: A, len: number, dir: 1 | -1): A {
    const out = new Float64Array(x.length);
    let run = 0;
    for (let i = 1; i < x.length; i++) {
        run = dir * (x[i]! - x[i - 1]!) > 0 ? run + 1 : 0;
        out[i] = run >= len ? 1 : 0;
    }
    return out;
}

/** Volume-weighted average price since the last anchor bar, with bands `mult` deviations away. */
export function vwap(x: A, vol: A, anchor: A, mult: number): [A, A, A] {
    const n = x.length;
    const mid = nan(n);
    const up = nan(n);
    const dn = nan(n);
    let pv = 0;
    let v = 0;
    let ppv = 0;
    let on = false;
    for (let i = 0; i < n; i++) {
        if (anchor[i]) {
            pv = v = ppv = 0;
            on = true;
        }
        if (!on) continue;
        pv += x[i]! * vol[i]!;
        v += vol[i]!;
        ppv += x[i]! * x[i]! * vol[i]!;
        if (!v) continue;
        const m = pv / v;
        const d = mult * Math.sqrt(Math.max(ppv / v - m * m, 0));
        mid[i] = m;
        up[i] = m + d;
        dn[i] = m - d;
    }
    return [mid, up, dn];
}

/** 1 on the first bar of each trading day. */
export function newDay(b: Bars): A {
    const out = new Float64Array(b.n);
    for (let i = 1; i < b.n; i++) out[i] = tradingDay(b.time[i]!) !== tradingDay(b.time[i - 1]!) ? 1 : 0;
    return out;
}

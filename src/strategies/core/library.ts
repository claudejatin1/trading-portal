/**
 * Building blocks Pine Script doesn't have built in. Each one exists twice: a column version
 * for backtests here, and the Pine v6 function that goes into an exported script when used.
 */
import { istMinute, type Bars } from './bars';
import * as ta from './indicators';

type Col = Float64Array;

export interface LibFn {
    run(b: Bars, col: (i: number) => Col, num: (i: number) => number): Col | Col[];
    pine: string;
    /** Clock values the Pine version reads (declared at the top of the script). */
    needs?: string[];
    label: string;
    purpose: string;
}

/** Minutes since the trading day began at 05:30 IST. */
const sinceOpen = (min: number): number => (((min - 330) % 1440) + 1440) % 1440;

/** High or low of a clock window; missing until the window has closed, then fixed for the day. */
function windowExtreme(b: Bars, from: number, to: number, dir: 1 | -1): Col {
    const day = ta.newDay(b);
    const src = dir === 1 ? b.high : b.low;
    const out = new Float64Array(b.n).fill(NaN);
    const a = sinceOpen(from);
    const z = sinceOpen(to);
    let v = NaN;
    for (let i = 0; i < b.n; i++) {
        if (day[i]) v = NaN;
        const m = sinceOpen(istMinute(b.time[i]!));
        if (m >= a && m < z) v = v !== v || dir * src[i]! > dir * v ? src[i]! : v;
        if (m >= z) out[i] = v;
    }
    return out;
}

function dayExtreme(b: Bars, dir: 1 | -1): Col {
    const day = ta.newDay(b);
    const src = dir === 1 ? b.high : b.low;
    const out = new Float64Array(b.n);
    let v = NaN;
    for (let i = 0; i < b.n; i++) {
        v = day[i] || v !== v || dir * src[i]! > dir * v ? src[i]! : v;
        out[i] = v;
    }
    return out;
}

const windowPine = (name: string, src: 'high' | 'low', pick: 'max' | 'min'): string => `// ${src === 'high' ? 'High' : 'Low'} of a clock window (IST minutes). na until the window has closed.
${name}(int fromMin, int toMin) =>
    var float v = na
    int m = (tod - 330 + 1440) % 1440
    int a = (fromMin - 330 + 1440) % 1440
    int b = (toMin - 330 + 1440) % 1440
    if newDay
        v := na
    if m >= a and m < b
        v := na(v) ? ${src} : math.${pick}(v, ${src})
    m >= b ? v : na`;

export const LIB: Record<string, LibFn> = {
    f_winHigh: {
        run: (b, _, n) => windowExtreme(b, n(0), n(1), 1),
        pine: windowPine('f_winHigh', 'high', 'max'),
        needs: ['tod', 'newDay'],
        label: 'Time-window high',
        purpose: 'Marks the top of the price range set in a fixed part of the day',
    },
    f_winLow: {
        run: (b, _, n) => windowExtreme(b, n(0), n(1), -1),
        pine: windowPine('f_winLow', 'low', 'min'),
        needs: ['tod', 'newDay'],
        label: 'Time-window low',
        purpose: 'Marks the bottom of the price range set in a fixed part of the day',
    },
    f_dayHigh: {
        run: (b) => dayExtreme(b, 1),
        pine: `// Highest price so far today
f_dayHigh() =>
    var float v = na
    v := newDay or na(v) ? high : math.max(v, high)
    v`,
        needs: ['newDay'],
        label: 'High of the day',
        purpose: 'The highest price so far today',
    },
    f_dayLow: {
        run: (b) => dayExtreme(b, -1),
        pine: `// Lowest price so far today
f_dayLow() =>
    var float v = na
    v := newDay or na(v) ? low : math.min(v, low)
    v`,
        needs: ['newDay'],
        label: 'Low of the day',
        purpose: 'The lowest price so far today',
    },
    f_profile: {
        run: (b, _, n) => {
            const rows = n(0);
            const day = ta.newDay(b);
            const poc = new Float64Array(b.n).fill(NaN);
            const vah = new Float64Array(b.n).fill(NaN);
            const val = new Float64Array(b.n).fill(NaN);
            let start = 0;
            let p = NaN;
            let h = NaN;
            let l = NaN;
            const px = (i: number) => (b.high[i]! + b.low[i]! + b.close[i]!) / 3;
            for (let i = 0; i < b.n; i++) {
                if (day[i]) {
                    let lo = Infinity;
                    let hi = -Infinity;
                    for (let j = start; j < i; j++) {
                        lo = Math.min(lo, px(j));
                        hi = Math.max(hi, px(j));
                    }
                    const st = (hi - lo) / rows;
                    if (st > 0) {
                        const bins = new Float64Array(rows);
                        let total = 0;
                        for (let j = start; j < i; j++) {
                            const k = Math.min(rows - 1, Math.floor((px(j) - lo) / st));
                            bins[k] = bins[k]! + b.volume[j]!;
                            total += b.volume[j]!;
                        }
                        let top = 0;
                        for (let k = 1; k < rows; k++) if (bins[k]! > bins[top]!) top = k;
                        let a = top;
                        let z = top;
                        let acc = bins[top]!;
                        while (acc < total * 0.7 && (a > 0 || z < rows - 1)) {
                            const up = z < rows - 1 ? bins[z + 1]! : -1;
                            const dn = a > 0 ? bins[a - 1]! : -1;
                            if (up >= dn) {
                                z++;
                                acc += up;
                            } else {
                                a--;
                                acc += dn;
                            }
                        }
                        p = lo + st * (top + 0.5);
                        h = lo + st * (z + 1);
                        l = lo + st * a;
                    }
                    start = i;
                }
                poc[i] = p;
                vah[i] = h;
                val[i] = l;
            }
            return [poc, vah, val];
        },
        pine: `// Yesterday's volume profile: busiest price (POC) and the 70% value area
f_profile(int rows) =>
    var array<float> ps = array.new<float>()
    var array<float> vs = array.new<float>()
    var float poc = na
    var float vah = na
    var float val = na
    if newDay and array.size(ps) > 0
        float lo = array.min(ps)
        float hi = array.max(ps)
        float st = (hi - lo) / rows
        if st > 0
            array<float> bins = array.new<float>(rows, 0.0)
            for i = 0 to array.size(ps) - 1
                int k = math.min(rows - 1, int(math.floor((array.get(ps, i) - lo) / st)))
                array.set(bins, k, array.get(bins, k) + array.get(vs, i))
            float total = array.sum(bins)
            int top = array.indexof(bins, array.max(bins))
            int a = top
            int z = top
            float acc = array.get(bins, top)
            while acc < total * 0.7 and (a > 0 or z < rows - 1)
                float up = z < rows - 1 ? array.get(bins, z + 1) : -1.0
                float dn = a > 0 ? array.get(bins, a - 1) : -1.0
                if up >= dn
                    z += 1
                    acc += up
                else
                    a -= 1
                    acc += dn
            poc := lo + st * (top + 0.5)
            vah := lo + st * (z + 1)
            val := lo + st * a
        array.clear(ps)
        array.clear(vs)
    array.push(ps, hlc3)
    array.push(vs, volume)
    [poc, vah, val]`,
        needs: ['newDay'],
        label: 'Volume profile (previous day)',
        purpose: 'Finds the price with the most volume and the zone that held 70% of it',
    },
    f_haOpen: {
        run: (b) => {
            const o = new Float64Array(b.n);
            for (let i = 0; i < b.n; i++) {
                o[i] = i ? (o[i - 1]! + (b.open[i - 1]! + b.high[i - 1]! + b.low[i - 1]! + b.close[i - 1]!) / 4) / 2 : (b.open[0]! + b.close[0]!) / 2;
            }
            return o;
        },
        pine: `// Heikin-Ashi open
f_haOpen() =>
    var float o = na
    o := na(o[1]) ? (open + close) / 2 : (o[1] + ohlc4[1]) / 2
    o`,
        label: 'Heikin-Ashi candles',
        purpose: 'Averages candles so trends show as runs of one colour',
    },
    f_kama: {
        run: (b, c, n) => {
            const x = c(0);
            const len = n(1);
            const f = 2 / (n(2) + 1);
            const s = 2 / (n(3) + 1);
            const o = new Float64Array(b.n);
            const step = new Float64Array(b.n).fill(NaN);
            for (let i = 1; i < b.n; i++) step[i] = Math.abs(x[i]! - x[i - 1]!);
            const path = ta.sum(step, len);
            for (let i = 0; i < b.n; i++) {
                if (!i) {
                    o[i] = x[i]!;
                    continue;
                }
                const er = i >= len ? Math.abs(x[i]! - x[i - len]!) / path[i]! : 0;
                const sc = Math.pow((er === er ? er : 0) * (f - s) + s, 2);
                o[i] = o[i - 1]! + sc * (x[i]! - o[i - 1]!);
            }
            return o;
        },
        pine: `// Kaufman's adaptive average: quick in trends, slow in chop
f_kama(float src, int len, int fast, int slow) =>
    var float k = na
    float path = math.sum(math.abs(src - src[1]), len)
    float er = nz(math.abs(src - src[len]) / path)
    float sc = math.pow(er * (2 / (fast + 1) - 2 / (slow + 1)) + 2 / (slow + 1), 2)
    k := na(k[1]) ? src : k[1] + sc * (src - k[1])
    k`,
        label: 'KAMA (adaptive average)',
        purpose: 'Follows price closely in trends and barely moves in sideways markets',
    },
    f_chandDir: {
        run: (b, _, n) => {
            const len = n(0);
            const mult = n(1);
            const a = ta.atr(b, len);
            const hh = ta.highest(b.high, len);
            const ll = ta.lowest(b.low, len);
            const o = new Float64Array(b.n);
            let pl = NaN;
            let ps = NaN;
            let d = 1;
            for (let i = 0; i < b.n; i++) {
                const ls = hh[i]! - mult * a[i]!;
                const ss = ll[i]! + mult * a[i]!;
                const pc = i ? b.close[i - 1]! : NaN;
                const l2 = pc > pl ? Math.max(ls, pl) : ls;
                const s2 = pc < ps ? Math.min(ss, ps) : ss;
                d = b.close[i]! > ps ? 1 : b.close[i]! < pl ? -1 : d;
                pl = l2;
                ps = s2;
                o[i] = d;
            }
            return o;
        },
        pine: `// Chandelier exit direction: 1 up, -1 down
f_chandDir(int len, float mult) =>
    float a = mult * ta.atr(len)
    float ls = ta.highest(high, len) - a
    float ss = ta.lowest(low, len) + a
    var float pl = na
    var float ps = na
    var int d = 1
    float l2 = close[1] > pl ? math.max(ls, pl) : ls
    float s2 = close[1] < ps ? math.min(ss, ps) : ss
    d := close > ps ? 1 : close < pl ? -1 : d
    pl := l2
    ps := s2
    d`,
        label: 'Chandelier exit',
        purpose: 'Trails a stop a fixed number of ATRs from the recent high or low',
    },
    f_stDir: {
        run: (b, _, n) => ta.supertrend(b, n(0), n(1))[1],
        pine: `// Supertrend direction only: -1 up, 1 down
f_stDir(float factor, int len) =>
    [_line, d] = ta.supertrend(factor, len)
    d`,
        label: 'Supertrend',
        purpose: 'Shows trend direction with an ATR-based line that price has to cross to flip',
    },
};

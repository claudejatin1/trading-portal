/**
 * Searching for better settings without fooling yourself.
 *
 * The data is cut into three parts in time order: training (50%), validation (25%) and test (25%).
 * Settings are ranked by the WEAKER of their training and validation scores, averaged with the
 * settings next to them, so a lucky spike surrounded by losers ranks low. The test part is opened
 * once, for the winner only.
 */
import { higherOptions, type StrategyConfig } from './config';
import { evaluate, simInput, type Market, type MoneySettings } from './run';
import { simulate } from './engine';
import { computeStats, type Stats } from './metrics';
import type { StrategyDef } from './types';

/** One setting to vary. `key` is p.<rule setting>, f.<filter>, or a name such as stopX. */
export interface Axis {
    key: string;
    label: string;
    values: number[];
}

export interface AxisRange {
    key: string;
    label: string;
    min: number;
    max: number;
    step: number;
    /** Fixed choices instead of a range. */
    choices?: number[];
    on: boolean;
    int: boolean;
}

export function getAt(c: StrategyConfig, key: string): number {
    if (key.startsWith('p.')) return c.params[key.slice(2)]!;
    if (key.startsWith('f.')) return c.filters[key.slice(2) as keyof StrategyConfig['filters']];
    return c[key as 'atrLen' | 'stopX' | 'targetX' | 'trailX' | 'limit'];
}

export function setAt(c: StrategyConfig, key: string, v: number): StrategyConfig {
    if (key.startsWith('p.')) return { ...c, params: { ...c.params, [key.slice(2)]: v } };
    if (key.startsWith('f.')) return { ...c, filters: { ...c.filters, [key.slice(2)]: v } };
    return { ...c, [key]: v };
}

const round = (v: number): number => Number(v.toFixed(6));

/** Sensible ranges to start from, around the current settings. */
export function defaultAxes(d: StrategyDef, c: StrategyConfig): AxisRange[] {
    const out: AxisRange[] = [];
    let on = 0;
    for (const p of d.params) {
        const cur = c.params[p.key]!;
        if (p.kind === 'tf') {
            out.push({ key: `p.${p.key}`, label: p.label, min: 0, max: 0, step: 0, choices: higherOptions(c.tf).slice(0, 4), on: false, int: true });
            continue;
        }
        if (p.kind === 'clock') continue;
        const lo = Math.max(p.min, p.kind === 'int' ? Math.round(cur * 0.5) : round(Math.round((cur * 0.5) / p.step) * p.step));
        const hi = Math.min(p.max, p.kind === 'int' ? Math.round(cur * 1.8) : round(Math.round((cur * 1.6) / p.step) * p.step));
        const step = Math.max(p.step, p.kind === 'int' ? Math.max(1, Math.round((hi - lo) / 5)) : round(Math.ceil((hi - lo) / 5 / p.step) * p.step));
        out.push({ key: `p.${p.key}`, label: p.label, min: lo, max: Math.max(hi, lo + step), step, on: on++ < 2, int: p.kind === 'int' });
    }
    const x = (v: number, lo: number, hi: number): [number, number] => [Math.max(lo, round(Math.round(v * 0.5 * 2) / 2)), Math.min(hi, round(Math.round(v * 1.8 * 2) / 2))];
    out.push({ key: 'atrLen', label: 'ATR period', min: 7, max: 28, step: 7, on: false, int: true });
    const [s0, s1] = c.stopX > 0 ? x(c.stopX, 0.5, 6) : [0, 1];
    out.push({ key: 'stopX', label: d.stop.type === 'atr' ? 'Stop-loss, × ATR' : 'Room beyond stop level, × ATR', min: s0, max: Math.max(s1, s0 + 0.5), step: 0.5, on: true, int: false });
    if (d.target.type === 'rr' || d.target.type === 'atr') {
        const [t0, t1] = x(c.targetX, 0.5, 8);
        out.push({ key: 'targetX', label: d.target.type === 'rr' ? 'Target, × stop distance' : 'Target, × ATR', min: t0, max: Math.max(t1, t0 + 0.5), step: 0.5, on: true, int: false });
    }
    out.push({ key: 'trailX', label: 'Trailing stop, × ATR (0 = off)', min: 0, max: 5, step: 1, on: c.trailX > 0, int: false });
    out.push({ key: 'f.trend', label: 'Extra filter: trend EMA', min: 0, max: 0, step: 0, choices: [0, 100, 200], on: false, int: true });
    out.push({ key: 'f.adxMin', label: 'Extra filter: least ADX', min: 0, max: 0, step: 0, choices: [0, 18, 25], on: false, int: true });
    out.push({ key: 'f.volX', label: 'Extra filter: least volume, × average', min: 0, max: 0, step: 0, choices: [0, 1.2, 1.6], on: false, int: false });
    return out;
}

export function axisValues(a: AxisRange): number[] {
    if (a.choices) return a.choices;
    const out: number[] = [];
    const step = a.step > 0 ? a.step : 1;
    for (let v = a.min; v <= a.max + step * 1e-6 && out.length < 60; v += step) out.push(a.int ? Math.round(v) : round(v));
    return [...new Set(out)];
}

/** Settings that make no sense together, such as a "fast" average slower than the "slow" one. */
function sensible(c: StrategyConfig): boolean {
    const p = c.params;
    const chain = [p.fast, p.mid, p.slow].filter((v): v is number => v !== undefined);
    for (let i = 1; i < chain.length; i++) if (chain[i]! <= chain[i - 1]!) return false;
    if (p.quick !== undefined && p.slow !== undefined && p.quick >= p.slow) return false;
    if (p.inner !== undefined && p.outer !== undefined && p.inner >= p.outer) return false;
    if (p.waitMin !== undefined && p.waitMax !== undefined && p.waitMin >= p.waitMax) return false;
    return c.stopX > 0 || c.targetX > 0;
}

function seeded(seed: number): () => number {
    let a = seed;
    return () => {
        a = (a * 1664525 + 1013904223) >>> 0;
        return a / 4294967296;
    };
}

/** Every combination, or an even random draw of `max` of them. The current settings always come first. */
export function combos(c: StrategyConfig, axes: Axis[], max: number): { list: number[][]; total: number } {
    const sizes = axes.map((a) => a.values.length);
    const total = sizes.reduce((x, y) => x * y, 1);
    const pick = (n: number): number[] => {
        const v: number[] = [];
        for (let i = axes.length - 1; i >= 0; i--) {
            v[i] = axes[i]!.values[n % sizes[i]!]!;
            n = Math.floor(n / sizes[i]!);
        }
        return v;
    };
    const list: number[][] = [axes.map((a) => getAt(c, a.key))];
    const seen = new Set([list[0]!.join()]);
    const add = (v: number[]): void => {
        const k = v.join();
        if (seen.has(k)) return;
        seen.add(k);
        if (sensible(apply(c, axes, v))) list.push(v);
    };
    if (total <= max) for (let n = 0; n < total; n++) add(pick(n));
    else {
        const r = seeded(20261223);
        for (let tries = 0; list.length < max && tries < max * 20; tries++) add(pick(Math.floor(r() * total)));
    }
    return { list, total };
}

export function apply(c: StrategyConfig, axes: Axis[], v: number[]): StrategyConfig {
    let out = c;
    axes.forEach((a, i) => (out = setAt(out, a.key, v[i]!)));
    return out;
}

/**
 * How good a stretch was, for its risk: average result divided by its spread, shrunk when there are
 * few trades and when the drawdown is deep. Profit alone never decides.
 */
export function quality(s: Stats, least: number): number {
    if (s.trades < least) return -Infinity;
    const perTrade = s.tStat / Math.sqrt(s.trades);
    return 10 * perTrade * (s.trades / (s.trades + 20)) * (perTrade > 0 ? 1 - Math.min(80, s.maxDDPct) / 100 : 1);
}

export interface Candidate {
    values: number[];
    train: Stats;
    valid: Stats;
    /** Weaker of the training and validation scores. */
    score: number;
    /** The same, averaged with its neighbours. This is what the ranking uses. */
    steady: number;
}

/** Average each score with its nearest neighbours in the search space. */
function steadyScores(axes: Axis[], rows: { values: number[]; score: number }[]): number[] {
    const pos = axes.map((a) => new Map(a.values.map((v, i) => [v, i])));
    const at = rows.map((r) => r.values.map((v, i) => (pos[i]!.get(v) ?? a0(axes[i]!, v)) / Math.max(1, axes[i]!.values.length - 1)));
    const worst = Math.min(0, ...rows.map((r) => (Number.isFinite(r.score) ? r.score : 0)));
    const val = rows.map((r) => (Number.isFinite(r.score) ? r.score : worst));
    const k = Math.min(rows.length - 1, Math.max(2, axes.length * 2));
    return rows.map((r, i) => {
        if (!Number.isFinite(r.score)) return -Infinity;
        if (k < 1) return r.score;
        const near: [number, number][] = [];
        for (let j = 0; j < rows.length; j++) {
            if (j === i) continue;
            let d = 0;
            for (let x = 0; x < axes.length; x++) d += (at[i]![x]! - at[j]![x]!) ** 2;
            if (near.length < k) near.push([d, val[j]!]);
            else {
                let m = 0;
                for (let q = 1; q < k; q++) if (near[q]![0] > near[m]![0]) m = q;
                if (d < near[m]![0]) near[m] = [d, val[j]!];
            }
        }
        return 0.5 * r.score + (0.5 * near.reduce((s, x) => s + x[1], 0)) / near.length;
    });
}
/** Where a value that isn't on the grid falls. */
function a0(a: Axis, v: number): number {
    let i = 0;
    while (i < a.values.length && a.values[i]! < v) i++;
    return Math.max(0, i - 0.5);
}

export type Progress = (done: number, total: number) => void;
export interface Control {
    onProgress?: Progress;
    cancelled?: () => boolean;
}
const pause = (): Promise<void> => new Promise((r) => setTimeout(r));

export interface OptimizeResult {
    axes: Axis[];
    tried: number;
    total: number;
    top: Candidate[];
    best: Candidate | null;
    bestTest: Stats | null;
    /** The settings you started with, on the same three parts. */
    base: Candidate;
    baseTest: Stats;
    /** Times where training ends and validation ends. */
    cut1: number;
    cut2: number;
    from: number;
    to: number;
}

export async function optimize(d: StrategyDef, c: StrategyConfig, m: Market, money: MoneySettings, axes: Axis[], max: number, range: [number, number], ctl: Control = {}): Promise<OptimizeResult> {
    const b = m.ctx.bars;
    const [a, z] = range;
    const i1 = a + Math.floor((z - a) * 0.5);
    const i2 = a + Math.floor((z - a) * 0.75);
    const per = m.ex.daysPerYear;
    const { list, total } = combos(c, axes, max);
    const rows: Candidate[] = [];
    let last = performance.now();
    for (let n = 0; n < list.length; n++) {
        const cfg = apply(c, axes, list[n]!);
        const ev = evaluate(d, cfg, m);
        // The search stops at the end of validation: the test part is never run here.
        const sim = simulate(b, simInput(ev, cfg, m, money), a, i2);
        const train = computeStats(b, sim, money.capital, per, a, i1);
        const valid = computeStats(b, sim, money.capital, per, i1, i2);
        rows.push({ values: list[n]!, train, valid, score: Math.min(quality(train, 15), quality(valid, 8)), steady: 0 });
        if (performance.now() - last > 60) {
            ctl.onProgress?.(n + 1, list.length);
            await pause();
            if (ctl.cancelled?.()) throw new Error('Stopped');
            last = performance.now();
        }
    }
    const steady = steadyScores(axes, rows);
    rows.forEach((r, i) => (r.steady = steady[i]!));
    const base = rows[0]!;
    const ranked = [...rows].sort((x, y) => y.steady - x.steady).filter((r) => Number.isFinite(r.steady));
    const test = (v: number[]): Stats => {
        const cfg = apply(c, axes, v);
        const sim = simulate(b, simInput(evaluate(d, cfg, m), cfg, m, money), i2, z);
        return computeStats(b, sim, money.capital, per, i2, z);
    };
    const best = ranked[0] ?? null;
    ctl.onProgress?.(list.length, list.length);
    return { axes, tried: list.length, total, top: ranked.slice(0, 40), best, bestTest: best ? test(best.values) : null, base, baseTest: test(base.values), cut1: b.time[i1]!, cut2: b.time[i2]!, from: b.time[a]!, to: b.time[z - 1]! };
}

export interface Fold {
    trainFrom: number;
    trainTo: number;
    testTo: number;
    values: number[] | null;
    train: Stats | null;
    test: Stats | null;
    /** The original settings on the same test stretch. */
    fixed: Stats;
}

export interface WalkResult {
    axes: Axis[];
    folds: Fold[];
    tried: number;
    /** Compounded return over all test stretches, %. */
    outPct: number;
    fixedPct: number;
    outTrades: number;
    /** Test return per day divided by training return per day. */
    efficiency: number;
    /** Stitched test-only equity, starting at 100. */
    curve: { t: number[]; v: number[] };
}

/**
 * Walk-forward: choose settings on one stretch, trade them on the next unseen stretch, move on.
 * Joined together, the test stretches show what re-tuning on a schedule would really have done.
 */
export async function walkForward(d: StrategyDef, c: StrategyConfig, m: Market, money: MoneySettings, axes: Axis[], max: number, range: [number, number], folds = 5, ctl: Control = {}): Promise<WalkResult> {
    const b = m.ctx.bars;
    const [a, z] = range;
    const per = m.ex.daysPerYear;
    const len = z - a;
    const train = Math.floor(len * 0.4);
    const step = Math.floor((len - train) / folds);
    const spans = Array.from({ length: folds }, (_, k) => ({ x: a + k * step, y: a + k * step + train, w: k === folds - 1 ? z : a + (k + 1) * step + train }));
    const { list } = combos(c, axes, max);
    const scores: { values: number[]; score: number }[][] = spans.map(() => []);
    const stats: Stats[][] = spans.map(() => []);
    let last = performance.now();
    for (let n = 0; n < list.length; n++) {
        const cfg = apply(c, axes, list[n]!);
        const input = simInput(evaluate(d, cfg, m), cfg, m, money);
        spans.forEach((s, k) => {
            const st = computeStats(b, simulate(b, input, s.x, s.y), money.capital, per);
            stats[k]!.push(st);
            scores[k]!.push({ values: list[n]!, score: quality(st, 12) });
        });
        if (performance.now() - last > 60) {
            ctl.onProgress?.(n + 1, list.length);
            await pause();
            if (ctl.cancelled?.()) throw new Error('Stopped');
            last = performance.now();
        }
    }
    const out: Fold[] = [];
    const curve = { t: [b.time[spans[0]!.y]!], v: [100] };
    let eq = 1;
    let fixedEq = 1;
    let trades = 0;
    let inDay = 0;
    let outDay = 0;
    spans.forEach((s, k) => {
        const steady = steadyScores(axes, scores[k]!);
        let bi = -1;
        steady.forEach((v, i) => {
            if (Number.isFinite(v) && (bi < 0 || v > steady[bi]!)) bi = i;
        });
        const run = (v: number[]): { st: Stats; eq: Float64Array } => {
            const cfg = apply(c, axes, v);
            const sim = simulate(b, simInput(evaluate(d, cfg, m), cfg, m, money), s.y, s.w);
            return { st: computeStats(b, sim, money.capital, per), eq: sim.equity };
        };
        const fixed = run(list[0]!).st;
        fixedEq *= 1 + fixed.netPct / 100;
        let test: Stats | null = null;
        if (bi >= 0) {
            const r = run(list[bi]!);
            test = r.st;
            const every = Math.max(1, Math.floor(r.eq.length / 60));
            for (let i = 0; i < r.eq.length; i += every) {
                curve.t.push(b.time[s.y + i]!);
                curve.v.push((eq * r.eq[i]! * 100) / money.capital);
            }
            eq *= 1 + test.netPct / 100;
            trades += test.trades;
            const st = stats[k]![bi]!;
            inDay += st.netPct / Math.max(1, st.days);
            outDay += test.netPct / Math.max(1, test.days);
        }
        curve.t.push(b.time[s.w - 1]!);
        curve.v.push(eq * 100);
        out.push({ trainFrom: b.time[s.x]!, trainTo: b.time[s.y]!, testTo: b.time[s.w - 1]!, values: bi >= 0 ? list[bi]! : null, train: bi >= 0 ? stats[k]![bi]! : null, test, fixed });
    });
    return { axes, folds: out, tried: list.length, outPct: (eq - 1) * 100, fixedPct: (fixedEq - 1) * 100, outTrades: trades, efficiency: inDay > 0 ? outDay / inDay : NaN, curve };
}

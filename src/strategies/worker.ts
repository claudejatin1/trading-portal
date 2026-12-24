/** Runs backtests off the main thread so the page stays responsive. */
import { DAY, resample, tradingDay, type Bars } from './core/bars';
import { classify, type Verdict } from './core/classify';
import { opposite, type StrategyConfig } from './core/config';
import type { Trade } from './core/engine';
import { parseExpr } from './core/lang';
import { EXCHANGES, anchorMin, type ChargeParts, type ExchangeId } from './core/markets';
import { monthly, thin, type MonthReturn, type Stats } from './core/metrics';
import { optimize, walkForward, type Axis, type OptimizeResult, type WalkResult } from './core/optimize';
import { regimeAt, regimes, type RegimeId, type RegimeStat } from './core/regime';
import { backtest, evaluate, makeMarket, type Backtest, type Market, type MoneySettings } from './core/run';
import { byId } from './defs/index';

export interface MarketSpec {
    ex: ExchangeId;
    symbol: string;
    tick: number;
    qtyStep: number;
    pointValue: number;
}

export interface Summary {
    all: Stats;
    inS: Stats;
    outS: Stats;
    windows: Stats[];
    regimes: Record<RegimeId, RegimeStat>;
    verdict: Verdict;
    /** Signals skipped because the account could not afford the smallest order. */
    tooSmall: number;
}

export interface Line {
    name: string;
    title: string;
    data: Float64Array;
}

/** The two ways of trading the same signals: as written, and against them. */
export interface BothWays {
    original: Summary;
    anti: Summary;
}

export interface FullResult extends Summary {
    /** The same signals traded the other way round, with what that would have cost. */
    other: Summary & { parts: ChargeParts };
    trades: Trade[];
    open: Trade | null;
    curve: { t: number[]; v: number[] };
    months: MonthReturn[];
    parts: ChargeParts;
    splitTime: number;
    unclear: number;
    ruined: boolean;
    /** For the chart: candles of the strategy's timeframe with every line on them. */
    bars: Bars;
    lines: Line[];
    osc: Line[];
    atr: Float64Array;
    stopLine: Float64Array;
    targetLine: Float64Array;
}

export type Request =
    | { type: 'market'; spec: MarketSpec; bases: Bars[]; pair: Bars[] }
    /** `other` is the same configuration turned round: see `opposite`. */
    | { type: 'run'; config: StrategyConfig; other: StrategyConfig; money: MoneySettings; from?: number; to?: number }
    | { type: 'both'; config: StrategyConfig; money: MoneySettings }
    | { type: 'optimize'; config: StrategyConfig; money: MoneySettings; axes: Axis[]; max: number; from?: number; to?: number }
    | { type: 'walk'; config: StrategyConfig; money: MoneySettings; axes: Axis[]; max: number; folds: number; from?: number; to?: number }
    | { type: 'now'; tf: number }
    | { type: 'cancel'; target: number };

export interface NowResult {
    regimes: RegimeId[];
    time: number;
    price: number;
    change24: number;
}

export type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string } | { id: number; progress: [number, number] };

let spec: MarketSpec | null = null;
let bases: Bars[] = [];
let pair: Bars[] = [];
let markets = new Map<number, Market>();
const stopped = new Set<number>();

/** The finest series that `tf` can be built from, preferring the longest history. */
function pickBase(list: Bars[], tf: number): Bars | null {
    const fits = list.filter((b) => b.tf <= tf && tf % b.tf === 0);
    if (!fits.length) return null;
    const want = tf <= 3 ? 1 : tf < 60 ? 5 : 60;
    return fits.find((b) => b.tf === want) ?? fits.sort((a, b) => b.tf - a.tf)[0]!;
}

function market(tf: number): Market {
    let m = markets.get(tf);
    if (m) return m;
    if (!spec) throw new Error('No price data is loaded yet.');
    const ex = EXCHANGES[spec.ex];
    const base = pickBase(bases, tf);
    if (!base) {
        const finest = Math.min(...bases.map((b) => b.tf));
        throw new Error(`This data has ${finest}-minute candles, so ${tf}-minute ones can't be built from it.`);
    }
    const anchor = anchorMin(ex);
    const p = pickBase(pair, tf);
    m = makeMarket(resample(base, tf, anchor, ex.always), ex, { ...spec, pair: p ? resample(p, tf, anchor, ex.always) : null });
    markets.set(tf, m);
    // Each timeframe keeps its own finished calculations; three at a time is plenty.
    if (markets.size > 3) markets.delete(markets.keys().next().value!);
    return m;
}

function def(c: StrategyConfig) {
    const d = byId.get(c.id);
    if (!d) throw new Error(`Unknown strategy ${c.id}`);
    return d;
}

function lines(ev: ReturnType<typeof evaluate>, text: string | undefined): Line[] {
    return (text ?? '')
        .split(';')
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
            const [name, title] = x.split('=').map((y) => y.trim()) as [string, string];
            const v = ev.ev(parseExpr(name));
            return { name, title, data: v.c ? v.c.slice() : new Float64Array(ev.ctx.n).fill(v.s) };
        });
}

const summary = (b: Backtest): Summary => ({ all: b.all, inS: b.inS, outS: b.outS, windows: b.windows, regimes: b.regimes, verdict: classify(b), tooSmall: b.sim.tooSmall });

const range = (m: Market, from?: number, to?: number): [number, number] => {
    const t = m.ctx.bars.time;
    let a = 0;
    let z = m.ctx.n;
    if (from != null) while (a < z && t[a]! < from) a++;
    if (to != null) while (z > a && t[z - 1]! > to) z--;
    return [a, z];
};

async function handle(id: number, r: Request, post: (x: Reply, move?: Transferable[]) => void): Promise<unknown> {
    const ctl = { onProgress: (a: number, b: number) => post({ id, progress: [a, b] }), cancelled: () => stopped.delete(id) };
    switch (r.type) {
        case 'market':
            spec = r.spec;
            bases = r.bases;
            pair = r.pair;
            markets = new Map();
            return true;
        case 'cancel':
            stopped.add(r.target);
            return true;
        case 'both': {
            // Both ways read the same signals, so the rules are worked out once.
            const d = def(r.config);
            const m = market(r.config.tf);
            const ev = evaluate(d, r.config, m);
            const test = (c: StrategyConfig): Summary => summary(backtest(d, c, m, r.money, { ev }));
            return { original: test(r.config), anti: test(opposite(r.config)) } satisfies BothWays;
        }
        case 'run': {
            const d = def(r.config);
            const m = market(r.config.tf);
            const ev = evaluate(d, r.config, m);
            const b = backtest(d, r.config, m, r.money, { from: r.from, to: r.to, detail: true, ev });
            const o = backtest(d, r.other, m, r.money, { from: r.from, to: r.to, ev });
            const src = m.ctx.bars;
            const out: FullResult = {
                ...summary(b),
                other: { ...summary(o), parts: o.sim.parts },
                trades: b.sim.trades,
                open: b.sim.open,
                curve: thin(src, b.sim),
                months: monthly(src, b.sim, r.money.capital),
                parts: b.sim.parts,
                splitTime: src.time[Math.min(b.splitIdx, src.n - 1)]!,
                unclear: b.sim.unclear,
                ruined: b.sim.ruined,
                bars: { ...src, time: src.time.slice(), open: src.open.slice(), high: src.high.slice(), low: src.low.slice(), close: src.close.slice(), volume: src.volume.slice() },
                lines: lines(ev, d.show),
                osc: lines(ev, d.osc),
                atr: ev.column('atr')!.slice(),
                stopLine: b.sim.stopLine!,
                targetLine: b.sim.targetLine!,
            };
            return out;
        }
        case 'optimize': {
            const m = market(r.config.tf);
            return (await optimize(def(r.config), r.config, m, r.money, r.axes, r.max, range(m, r.from, r.to), ctl)) satisfies OptimizeResult;
        }
        case 'walk': {
            const m = market(r.config.tf);
            return (await walkForward(def(r.config), r.config, m, r.money, r.axes, r.max, range(m, r.from, r.to), r.folds, ctl)) satisfies WalkResult;
        }
        case 'now': {
            const m = market(r.tf);
            const b = m.ctx.bars;
            const i = b.n - 1;
            let j = i;
            while (j > 0 && b.time[i]! - b.time[j]! < DAY && tradingDay(b.time[i]!) - tradingDay(b.time[j]!) < 2) j--;
            return { regimes: regimeAt(regimes(m.ctx), i), time: b.time[i]!, price: b.close[i]!, change24: (b.close[i]! / b.close[j]! - 1) * 100 } satisfies NowResult;
        }
    }
}

/** Typed arrays in a value, so they can be handed over instead of copied. */
function buffers(v: unknown, out: Set<ArrayBuffer> = new Set(), depth = 0): Set<ArrayBuffer> {
    if (ArrayBuffer.isView(v)) out.add(v.buffer as ArrayBuffer);
    else if (v && typeof v === 'object' && depth < 4) for (const x of Object.values(v)) if (x && typeof x === 'object') buffers(x, out, depth + 1);
    return out;
}

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<{ id: number; req: Request }>) => void) | null; postMessage(x: unknown, move?: Transferable[]): void };
scope.onmessage = (e) => {
    const { id, req } = e.data;
    const post = (x: Reply, move: Transferable[] = []): void => scope.postMessage(x, move);
    handle(id, req, post).then(
        (value) => post({ id, ok: true, value }, req.type === 'run' ? [...buffers(value)] : []),
        (err: unknown) => post({ id, ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
};

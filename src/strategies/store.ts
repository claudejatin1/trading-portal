/** What the page remembers: the chosen market, money settings, results and saved versions. */
import { DAY, MIN, fromRows, quality, type Bars, type Quality } from './core/bars';
import { defaultConfig, opposite, type StrategyConfig } from './core/config';
import { EXCHANGES, hoursOn, type Charges, type Exchange, type ExchangeId } from './core/markets';
import type { MoneySettings } from './core/run';
import { sampleRows } from './core/sample';
import { DEPTH, baseFor, delta, loadDelta, marketName, type DeltaMarket, type Depth, type LoadProgress } from './data/delta';
import { all, get, put, remove, type StoredSeries } from './data/db';
import { STRATEGIES, byId } from './defs/index';
import { ask } from './engineClient';
import type { BothWays, MarketSpec, Summary } from './worker';

export type Selection = { kind: 'delta'; symbol: string } | { kind: 'csv'; symbol: string } | { kind: 'sample'; symbol: 'SAMPLE' };

export interface StoredResult {
    key: string;
    market: string;
    /** See `resultId`. */
    id: string;
    summary: Summary;
    at: number;
    /** The charges, capital and depth it was run with, to spot results that are out of date. */
    setup: string;
}

export interface Version {
    key: string;
    id: string;
    name: string;
    config: StrategyConfig;
    createdAt: number;
    market: string;
    marketLabel: string;
    note: string;
    summary: Summary | null;
}

const LS = 'trading-portal.strategies';
interface Saved {
    sel: Selection;
    depth: Depth;
    pair: string;
    money: Partial<Record<ExchangeId, Partial<MoneySettings>>>;
}
function readSaved(): Partial<Saved> {
    try {
        return JSON.parse(localStorage.getItem(LS) ?? '{}') as Partial<Saved>;
    } catch {
        return {};
    }
}
const saved = readSaved();
/** No market was ever chosen in this browser. */
export const firstVisit = !saved.sel;

export const state = {
    sel: (saved.sel ?? { kind: 'delta', symbol: 'BTCUSD' }) as Selection,
    depth: (saved.depth && saved.depth in DEPTH ? saved.depth : 'standard') as Depth,
    pair: saved.pair ?? '',
    money: saved.money ?? {},
    /** By `resultId`. */
    results: new Map<string, StoredResult>(),
    versions: [] as Version[],
    /** Files and downloads kept in this browser, newest first. */
    series: [] as StoredSeries[],
    deltaMarkets: [] as DeltaMarket[],
};

function persist(): void {
    try {
        localStorage.setItem(LS, JSON.stringify({ sel: state.sel, depth: state.depth, pair: state.pair, money: state.money } satisfies Saved));
    } catch {
        /* private window: settings last until the page closes */
    }
}

// ── the chosen market ──────────────────────────────────────────────────────────────

export const marketKey = (): string => `${state.sel.kind}:${state.sel.symbol}`;
export const isSample = (): boolean => state.sel.kind === 'sample';
const csvSeries = (key: string): StoredSeries | undefined => state.series.find((s) => s.key === key);

export function exchange(): Exchange {
    if (state.sel.kind === 'csv') return EXCHANGES[csvSeries(state.sel.symbol)?.ex ?? 'nse_eq'];
    return EXCHANGES.delta;
}
export function marketLabel(): string {
    if (state.sel.kind === 'sample') return 'Sample data';
    if (state.sel.kind === 'csv') return csvSeries(state.sel.symbol)?.symbol ?? 'Your file';
    return state.sel.symbol;
}
export function sourceLabel(): string {
    if (state.sel.kind === 'sample') return 'made-up prices';
    if (state.sel.kind === 'csv') return `your file, ${exchange().short}`;
    return 'Delta Exchange India';
}

export function money(): MoneySettings {
    const ex = exchange();
    const m = state.money[ex.id] ?? {};
    const own = state.sel.kind === 'delta' ? state.deltaMarkets.find((x) => x.symbol === state.sel.symbol)?.takerFee : undefined;
    const base: Charges = { ...ex.charges, ...(own != null && own > 0 && own < 0.01 ? { feePct: Number((own * 100).toFixed(4)) } : {}) };
    return { capital: m.capital ?? ex.capital, intrabar: m.intrabar ?? 'worst', charges: { ...base, ...(m.charges ?? {}) } };
}
export function setMoney(m: Partial<MoneySettings> | null): void {
    const id = exchange().id;
    if (m) state.money[id] = { ...(state.money[id] ?? {}), ...m };
    else delete state.money[id];
    persist();
}
export const setupKey = (): string => JSON.stringify([money(), state.sel.kind === 'delta' ? state.depth : '', state.sel.kind === 'delta' ? pairSymbol() : state.pair]);

export function pairSymbol(): string {
    if (state.pair && state.pair !== state.sel.symbol) return state.pair;
    return state.sel.symbol === 'BTCUSD' ? 'ETHUSD' : 'BTCUSD';
}
export function setPair(p: string): void {
    state.pair = p;
    forget();
    persist();
}

export async function select(sel: Selection): Promise<void> {
    if (sel.kind === state.sel.kind && sel.symbol === state.sel.symbol) return;
    state.sel = sel;
    state.pair = '';
    state.results = new Map();
    forget();
    persist();
    await loadResults();
}
export function setDepth(d: Depth): void {
    state.depth = d;
    forget();
    persist();
}

// ── candles ────────────────────────────────────────────────────────────────────────

const loaded = new Map<string, StoredSeries>();
const loading = new Map<string, Promise<StoredSeries>>();
let pushed = '';
let epoch = 0;
/** Changes whenever the market or its data changes. Work started before that must not be used after it. */
export const dataEpoch = (): number => epoch;
function forget(): void {
    epoch++;
    loaded.clear();
    loading.clear();
    pushed = '';
}
/** Thrown when the market was changed while its data was still coming in. */
export const STOPPED = 'Stopped';

export type DataProgress = (text: string, p: LoadProgress) => void;

function sample(tf: 1 | 5 | 60, second: boolean): StoredSeries {
    const bars = { 1: 40 * 1440, 5: 300 * 288, 60: 900 * 24 }[tf];
    const end = Math.floor((Date.UTC(2026, 11, 23) - DAY) / (tf * MIN)) * tf * MIN;
    const rows = sampleRows({ tf, bars, end, start: second ? 3000 : 80000, seed: second ? 22 : 11, tick: second ? 0.05 : 0.5 });
    return { key: `sample:${second ? 'B' : 'A'}:${tf}`, source: 'sample', symbol: 'SAMPLE', name: 'Sample data', ex: 'delta', bars: fromRows(rows, tf), tick: second ? 0.05 : 0.5, qtyStep: 0.001, pointValue: 1, addedAt: Date.now() };
}

/** Largest timeframe step this market can offer from its data, and whether `tf` can be built. */
export function canBuild(tf: number): string | null {
    if (state.sel.kind !== 'csv') return null;
    const s = csvSeries(state.sel.symbol);
    if (!s) return 'That file is no longer stored here. Upload it again.';
    return s.bars.tf <= tf && tf % s.bars.tf === 0 ? null : `Your file has ${s.bars.tf}-minute candles, and ${tf}-minute ones can't be built from it`;
}

/** Make sure the worker holds the candles for `tf` (and for the second market when `pair` is set). */
export async function ensure(tf: number, pair: boolean, onProgress: DataProgress, signal?: AbortSignal): Promise<StoredSeries> {
    const base = baseFor(tf);
    const days = DEPTH[state.depth][base];
    const label = { 1: '1-minute', 5: '5-minute', 60: 'hourly' }[base];
    const started = epoch;
    const need = async (key: string, make: () => Promise<StoredSeries> | StoredSeries): Promise<StoredSeries> => {
        const hit = loaded.get(key);
        if (hit) return hit;
        // Two parts of the page may ask for the same candles at once: download them once.
        let job = loading.get(key);
        if (!job) {
            job = Promise.resolve(make());
            loading.set(key, job);
            const clear = (): void => void (loading.get(key) === job && loading.delete(key));
            job.then(clear, clear);
        }
        const s = await job;
        if (epoch !== started) throw new Error(STOPPED);
        loaded.set(key, s);
        return s;
    };
    let main: StoredSeries;
    if (state.sel.kind === 'delta') {
        let offline: Error | null = null;
        const list = await deltaMarkets().catch((e: Error) => {
            offline = e;
            return [] as DeltaMarket[];
        });
        const fetchOne = async (sym: string): Promise<StoredSeries> => {
            const m = list.find((x) => x.symbol === sym);
            if (m) return loadDelta(m, base, days, (p) => onProgress(`Downloading ${label} candles for ${sym}`, p), signal);
            // Without a connection, candles saved on an earlier visit still work.
            const kept = offline ? await get<StoredSeries>('series', `delta:${sym}:${base}`) : undefined;
            if (kept) return kept;
            throw offline ?? new Error(`${sym} is not trading on Delta Exchange India right now. Choose another market.`);
        };
        const sym = state.sel.symbol;
        const other = pairSymbol();
        main = await need(`main:${base}`, () => fetchOne(sym));
        if (pair) await need(`pair:${base}`, () => fetchOne(other));
    } else if (state.sel.kind === 'sample') {
        main = await need(`main:${base}`, () => sample(base, false));
        if (pair) await need(`pair:${base}`, () => sample(base, true));
    } else {
        const s = csvSeries(state.sel.symbol) ?? (await get<StoredSeries>('series', state.sel.symbol));
        if (!s) throw new Error('That file is no longer stored in this browser. Upload it again.');
        main = await need('main:csv', () => s);
        if (pair) {
            const p = csvSeries(state.pair);
            if (!p) throw new Error('This strategy compares two markets. Upload a second file and choose it as the second market.');
            await need('pair:csv', () => p);
        }
    }
    const tag = [...loaded.keys()].sort().join();
    if (tag !== pushed) {
        const spec: MarketSpec = { ex: main.ex, symbol: main.symbol, tick: main.tick, qtyStep: main.qtyStep, pointValue: main.pointValue };
        const pick = (p: string): Bars[] => [...loaded].filter(([k]) => k.startsWith(p)).map(([, s]) => s.bars);
        pushed = tag;
        await ask({ type: 'market', spec, bases: pick('main:'), pair: pick('pair:') });
    }
    if (epoch !== started) throw new Error(STOPPED);
    return main;
}

export const seriesQuality = (s: StoredSeries): Quality => quality(s.bars, EXCHANGES[s.ex].always ? null : (ms) => hoursOn(EXCHANGES[s.ex], ms)!);

let marketsPromise: Promise<DeltaMarket[]> | null = null;
export function deltaMarkets(): Promise<DeltaMarket[]> {
    marketsPromise ??= delta
        .markets()
        .then((l) => (state.deltaMarkets = l))
        .catch((e: unknown) => {
            marketsPromise = null;
            throw new Error(`Could not reach Delta Exchange (${e instanceof Error ? e.message : String(e)}). Check your connection, or use sample data or your own file.`);
        });
    return marketsPromise;
}
export { marketName };

// ── results and versions ───────────────────────────────────────────────────────────

/** STR001 is the strategy as written, STR001-A the same signals traded the other way round. */
const resultId = (id: string, anti: boolean): string => (anti ? `${id}-A` : id);
export const resultOf = (id: string, anti: boolean): StoredResult | null => state.results.get(resultId(id, anti)) ?? null;
/** How many strategies have a result for this way of trading. */
export const testedCount = (anti: boolean): number => STRATEGIES.filter((s) => state.results.has(resultId(s.id, anti))).length;

export async function loadResults(): Promise<void> {
    const key = marketKey();
    const known = new Set(STRATEGIES.flatMap((s) => [resultId(s.id, false), resultId(s.id, true)]));
    state.results = new Map((await all<StoredResult>('results')).filter((r) => r.market === key && known.has(r.id)).map((r) => [r.id, r]));
}

/** `started` is the data epoch the test began in: results that arrive after the market changed are dropped. */
export async function saveResults(strategy: string, found: Partial<BothWays>, started: number, setup: string): Promise<void> {
    if (started !== epoch) return;
    const market = marketKey();
    const list = [false, true].flatMap((anti): StoredResult[] => {
        const summary = anti ? found.anti : found.original;
        const id = resultId(strategy, anti);
        return summary ? [{ key: `${market}|${id}`, market, id, summary, at: Date.now(), setup }] : [];
    });
    for (const r of list) state.results.set(r.id, r);
    for (const r of list) await put('results', r);
}

export async function loadAll(): Promise<void> {
    const [series, versions] = await Promise.all([all<StoredSeries>('series'), all<Version>('versions')]);
    state.series = series.sort((a, b) => b.addedAt - a.addedAt);
    state.versions = versions.filter((v) => byId.has(v.id)).sort((a, b) => a.createdAt - b.createdAt);
    if (state.sel.kind === 'csv' && !csvSeries(state.sel.symbol)) state.sel = { kind: 'delta', symbol: 'BTCUSD' };
    await loadResults();
}

export async function addSeries(s: StoredSeries): Promise<boolean> {
    const ok = await put('series', s);
    state.series = [s, ...state.series.filter((x) => x.key !== s.key)];
    return ok;
}
export async function dropSeries(key: string): Promise<void> {
    await remove('series', key);
    state.series = state.series.filter((s) => s.key !== key);
    if (state.pair === key) state.pair = '';
    forget();
    if (state.sel.kind === 'csv' && state.sel.symbol === key) await select({ kind: 'delta', symbol: 'BTCUSD' });
}
export async function refreshSeries(): Promise<void> {
    state.series = (await all<StoredSeries>('series')).sort((a, b) => b.addedAt - a.addedAt);
}

export async function saveVersion(id: string, name: string, config: StrategyConfig, note: string, summary: Summary | null): Promise<Version> {
    const v: Version = { key: `v_${Date.now().toString(36)}`, id, name, config: structuredClone(config), createdAt: Date.now(), market: marketKey(), marketLabel: marketLabel(), note, summary };
    state.versions.push(v);
    await put('versions', v);
    return v;
}
export async function dropVersion(key: string): Promise<void> {
    state.versions = state.versions.filter((v) => v.key !== key);
    await remove('versions', key);
}

/**
 * The settings a strategy starts with on this market, as written or with every signal traded the other
 * way round. The written defaults are never changed.
 */
export function originalConfig(id: string, anti = false): StrategyConfig {
    const c = defaultConfig(byId.get(id)!);
    c.sizing.maxLev = exchange().leverage;
    return anti ? opposite(c) : c;
}
export { STRATEGIES, byId };

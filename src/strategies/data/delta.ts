/** Candle history from Delta Exchange India, saved in the browser and topped up on later visits. */
import { DeltaProvider, describe, parseCandles, type DeltaMarket } from '../../deltaProvider';
import { MIN, fromRows, toRows, type Row } from '../core/bars';
import { get, put, type StoredSeries } from './db';

const apiBase = (new URLSearchParams(location.search).get('api') || (import.meta.env.VITE_API_BASE_URL as string | undefined) || 'https://chartbe.onrender.com').replace(/\/$/, '');
export const delta = new DeltaProvider(['https://api.india.delta.exchange', apiBase + '/delta']);

export const marketName = describe;
export type { DeltaMarket };

/** Candles per request (Delta's limit is 2000). */
const PAGE = 2000;
const RES: Record<number, string> = { 1: '1m', 3: '3m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h' };

/** How far back each base series goes, in days. */
export const DEPTH = {
    quick: { label: 'Quick', 1: 21, 5: 120, 60: 540 },
    standard: { label: 'Standard', 1: 60, 5: 365, 60: 1095 },
    deep: { label: 'Deep', 1: 120, 5: 730, 60: 1825 },
} as const;
export type Depth = keyof typeof DEPTH;
/** The series a timeframe is built from: 1m for 1m and 3m, 5m for 5m to 30m, 1h for the rest. */
export const baseFor = (tf: number): 1 | 5 | 60 => (tf <= 3 ? 1 : tf < 60 ? 5 : 60);

export interface LoadProgress {
    done: number;
    total: number;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function page(symbol: string, res: string, from: number, to: number, signal?: AbortSignal): Promise<Row[]> {
    const q = new URLSearchParams({ resolution: res, symbol, start: String(Math.floor(from / 1000)), end: String(Math.floor(to / 1000)) });
    for (let attempt = 0; ; attempt++) {
        if (signal?.aborted) throw new Error('Stopped');
        try {
            return parseCandles(await delta.get(`/v2/history/candles?${q}`)) as Row[];
        } catch (e) {
            if (attempt >= 3) throw e;
            await wait(600 * 2 ** attempt);
        }
    }
}

/**
 * Candles for `symbol` going back `days`. Saved data is reused: only the missing newer or older
 * part is downloaded. The candle still forming is left out.
 */
export async function loadDelta(m: DeltaMarket, tf: 1 | 5 | 60, days: number, onProgress?: (p: LoadProgress) => void, signal?: AbortSignal): Promise<StoredSeries> {
    const step = tf * MIN;
    const now = Date.now();
    const want = Math.floor((now - days * 86_400_000) / step) * step;
    const key = `delta:${m.symbol}:${tf}`;
    const saved = await get<StoredSeries>('series', key);
    const old = saved ? toRows(saved.bars) : [];
    const spans: [number, number][] = [];
    const cut = (from: number, to: number): void => {
        for (let t = to; t > from; t -= PAGE * step) spans.push([Math.max(from, t - (PAGE - 1) * step), t]);
    };
    if (old.length) {
        const last = old[old.length - 1]!.time;
        if (now - last > 2 * step) cut(last, now);
        const known = saved!.askedFrom ?? old[0]!.time;
        if (known > want + step) cut(want, old[0]!.time - step);
    } else cut(want, now);

    const rows = new Map<number, Row>(old.map((r) => [r.time, r]));
    let done = 0;
    let failed: unknown = null;
    let failures = 0;
    onProgress?.({ done, total: spans.length });
    let next = 0;
    const lane = async (): Promise<void> => {
        while (next < spans.length) {
            const [a, z] = spans[next++]!;
            try {
                for (const r of await page(m.symbol, RES[tf]!, a, z, signal)) if (r.close > 0) rows.set(r.time, r);
            } catch (e) {
                if (signal?.aborted) throw e;
                failed = e;
                failures++;
            }
            onProgress?.({ done: ++done, total: spans.length });
        }
    };
    await Promise.all([lane(), lane(), lane(), lane()]);
    if (failures && (failures > spans.length * 0.2 || !rows.size)) {
        // Candles from an earlier visit are still good, just not up to the minute.
        if (saved && old.length > 100) return { ...saved, notes: ['Could not download the newest candles, so saved ones are used'] };
        throw new Error(`Delta Exchange did not answer (${failed instanceof Error ? failed.message : String(failed)}). Check your connection and try again.`);
    }
    const list = [...rows.values()].filter((r) => r.time + step <= now).sort((a, b) => a.time - b.time);
    if (list.length < 100) throw new Error(`Delta Exchange has only ${list.length} candles for ${m.symbol}, which is too few to test.`);
    const out: StoredSeries = {
        key,
        source: 'delta',
        symbol: m.symbol,
        name: describe(m),
        ex: 'delta',
        bars: fromRows(list, tf),
        tick: m.tickSize ?? 0,
        qtyStep: m.kind === 'spot' ? 0.0001 : m.contractValue,
        pointValue: 1,
        addedAt: now,
        askedFrom: failures ? undefined : Math.min(want, saved?.askedFrom ?? Infinity),
        notes: failures ? [`${failures} of ${spans.length} downloads failed, so some candles are missing`] : undefined,
    };
    if (spans.length) await put('series', out);
    return out;
}
